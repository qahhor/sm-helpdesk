import { expect, it } from 'vitest';
import { customerHistory } from '@/modules/hdt/api/history';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

it('отбирает только автора текущей организации, без подписок, самой карточки и подмены номера', async () => {
  const f = await seedTwoOrgs();
  const staff = staffCtx(f.l1);
  const { aOrg, aPrivate, aMine } = f.tickets;
  const number = aOrg.number;
  await pools.root.query("insert into hdt_ticket_watchers (org_id,ticket_id,user_id,source) values ($1,$2,$3,'manual')", [
    f.orgA.orgId, aPrivate.ticketId, f.aUser.userId,
  ]);
  const other = await pools.root.query(
    `insert into hdt_tickets(org_id,author_id,type,impact,priority,visibility,title,description,locale,source)
     values ($1,$2,'bug','major','p2','org','Другая организация','Описание','ru','portal') returning number`,
    [f.orgB.orgId, f.aUser.userId],
  );
  expect(await customerHistory(staff, { number })).toEqual({
    kind: 'list',
    items: [{ number: aMine.number, title: aMine.title, source: 'portal', status: expect.any(String), createdOn: expect.any(Date) }],
  });
  for (const selected of [aPrivate.number, Number(other.rows[0].number), number, 2147483647]) {
    expect(await customerHistory(staff, { number, selected })).toBeNull();
  }
  expect(await customerHistory(staff, { number: aPrivate.number })).toEqual({ kind: 'list', items: [] });
  await expect(customerHistory(staff, { number, authorId: f.aAdmin.userId })).rejects.toMatchObject({ code: 'invalid_input' });
  // Подделанный контекст в обход типов не даёт боту права читать историю.
  const bot = { ...staff, actor: { ...staff.actor, staffRole: 'agent_bot' } } as unknown as typeof staff;
  await expect(customerHistory(bot, { number })).rejects.toMatchObject({ code: 'forbidden' });
});

it('проверяет отправителя обеих карточек заново при выборе', async () => {
  const f = await seedTwoOrgs();
  const staff = staffCtx(f.l1);
  const number = f.tickets.aMine.number;
  const selected = f.tickets.aOrg.number;
  expect(await customerHistory(staff, { number, selected })).toMatchObject({ kind: 'detail' });
  await pools.root.query("update hdt_tickets set source='email', sender_unconfirmed=true where number=$1", [number]);
  expect(await customerHistory(staff, { number })).toBeNull();
  expect(await customerHistory(staff, { number, selected })).toBeNull();
  expect(await customerHistory(staff, { number: selected, selected: number })).toBeNull();
  expect(await customerHistory(staff, { number: 2147483647, selected })).toBeNull();
});

it('не связывает обращения по непроверенному адресу гостя даже после привязки к организации', async () => {
  const f = await seedTwoOrgs();
  const staff = staffCtx(f.l1);
  const number = f.tickets.aOrg.number;
  const selected = f.tickets.aMine.number;
  await pools.root.query(`update auth."user" set "claimedEmail"='guest@users.invalid' where id=$1`, [f.aUser.userId]);
  await pools.root.query("update hdu_memberships set source='guest' where user_id=$1", [f.aUser.userId]);
  expect(await customerHistory(staff, { number })).toBeNull();
  expect(await customerHistory(staff, { number, selected })).toBeNull();
});

it('показывает шесть последних публичных сообщений по порядку, без событий, вложений, посещения и присутствия', async () => {
  const f = await seedTwoOrgs();
  const { aMine, aOrg } = f.tickets;
  await pools.root.query(
    `insert into hdt_ticket_messages(org_id,ticket_id,author_id,author_type,body,is_internal,created_on)
     select $1,$2,$3,'staff','Ответ '||i,i=8,now()+i*interval '1 minute' from generate_series(1,8) i`,
    [f.orgA.orgId, aOrg.ticketId, f.l1.userId],
  );
  const result = await customerHistory(staffCtx(f.l1), { number: aMine.number, selected: aOrg.number });
  expect(result).toEqual({
    kind: 'detail',
    item: { number: aOrg.number, title: aOrg.title, source: 'portal', status: expect.any(String), createdOn: expect.any(Date) },
    description: aOrg.title + ': подробное описание',
    messages: [2, 3, 4, 5, 6, 7].map((i) => ({ author: f.l1.name, authorType: 'staff', body: 'Ответ ' + i, createdOn: expect.any(Date) })),
    hasEarlier: true,
  });
  expect((await pools.root.query('select * from hdt_ticket_presence where ticket_id=$1', [aOrg.ticketId])).rows).toEqual([]);
  expect((await pools.root.query('select seen_on from hdt_ticket_reads where ticket_id=$1', [aOrg.ticketId])).rows).toEqual([{ seen_on: null }]);
});

it('сохраняет аудит доступа к тексту один раз за час, без аудита списка и отказов', async () => {
  const f = await seedTwoOrgs();
  const staff = staffCtx(f.l1);
  const number = f.tickets.aMine.number;
  const selected = f.tickets.aOrg.number;
  await customerHistory(staff, { number });
  await customerHistory(staff, { number, selected: f.tickets.aPrivate.number });
  const audit = async () => (await pools.root.query("select actor_id, object_id, diff from hdc_audit_log where action='ticket.viewed_by_staff'")).rows;
  expect(await audit()).toEqual([]);
  await customerHistory(staff, { number, selected });
  await customerHistory(staff, { number, selected });
  expect(await audit()).toEqual([{ actor_id: f.l1.userId, object_id: f.tickets.aOrg.ticketId, diff: { number: selected } }]);
});

it('при одинаковой дате берёт пять последних по идентификатору и ограничивает выбор этим списком', async () => {
  const f = await seedTwoOrgs();
  const staff = staffCtx(f.l1);
  const number = f.tickets.aMine.number;
  const r = await pools.root.query(
    `insert into hdt_tickets(org_id,author_id,type,impact,priority,visibility,title,description,locale,source,created_on)
     select $1,$2,'bug','major','p2','org','Запрос '||i,'Описание','ru','portal',now()+interval '1 day'
     from generate_series(1,6) i returning ticket_id,number`,
    [f.orgA.orgId, f.aUser.userId],
  );
  const items = r.rows.sort((a, b) => b.ticket_id.localeCompare(a.ticket_id)).map((row) => ({ number: Number(row.number) }));
  expect(await customerHistory(staff, { number })).toMatchObject({ kind: 'list', items: items.slice(0, 5) });
  expect(await customerHistory(staff, { number, selected: items[5]!.number })).toBeNull();
});
