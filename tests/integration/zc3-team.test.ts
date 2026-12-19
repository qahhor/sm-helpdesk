import { expect, test } from 'vitest';
import { changeTeam, readTeam, splitMessage } from '@/modules/hdt/api/team';
import { staffCtx, staffWithRole } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

test('ZC3. Внутренние шаги и передача черновика не подменяют личный ответ и не видны клиенту', async () => {
  const f = await seedTwoOrgs();
  const ctx = staffCtx(f.l1);
  const number = f.tickets.aOrg.number;
  await changeTeam(ctx, { number, kind: 'step', body: 'Проверить список' });
  await changeTeam(ctx, { number, kind: 'draft', body: 'Предлагаю уточнить номер.' });
  const list = await readTeam(staffCtx(f.care), number);
  const step = list.find((row) => row.kind === 'step')!;
  expect(list.some((row) => row.kind === 'draft' && row.body === 'Предлагаю уточнить номер.')).toBe(true);
  const toggle = { number, kind: 'toggle', id: step.id, done: true };
  await changeTeam(ctx, toggle);
  await expect(changeTeam(ctx, toggle)).rejects.toMatchObject({ code: 'changed' });
  expect((await readTeam(ctx, number)).find((r) => r.id === step.id)?.done).toBe(true);
  await expect(changeTeam(ctx, { number, kind: 'link', target: f.tickets.bOrg.number })).rejects.toThrow();
  await changeTeam(ctx, { number, kind: 'link', target: f.tickets.aPrivate.number });
  const reverse = (await readTeam(ctx, f.tickets.aPrivate.number)).find((r) => r.target === number);
  expect(reverse?.own).toBe(false);
  await expect(changeTeam(ctx, { number: f.tickets.aPrivate.number, kind: 'remove', id: reverse!.id })).rejects.toThrow();
  await changeTeam(ctx, { number, kind: 'remove', id: reverse!.id });
  expect((await readTeam(ctx, f.tickets.aPrivate.number)).some((r) => r.target === number)).toBe(false);
  const rows = await asActor(pools.app, f.aAdmin.actor, (db) => db.query('select * from hdt_team_items'));
  expect(rows.rows).toHaveLength(0);
  await expect(readTeam(staffCtx(await staffWithRole('product')), number)).rejects.toThrow();
});

test('ZC3. Отделяем публичное сообщение только один раз с новым сроком и тем же автором', async () => {
  const f = await seedTwoOrgs();
  const ctx = staffCtx(f.l1);
  const ticket = f.tickets.aOrg;
  const message = await pools.root.query(`insert into hdt_ticket_messages (ticket_id,org_id,author_id,author_type,body,is_internal)
    select ticket_id,org_id,author_id,'client','Отдельно проверьте вторую отгрузку.',false from hdt_tickets where ticket_id=$1 returning message_id`, [ticket.ticketId]);
  const input = { number: ticket.number, message: message.rows[0].message_id, title: 'Вторая отгрузка' };
  await expect(splitMessage(ctx, { ...input, number: f.tickets.bOrg.number })).rejects.toThrow();
  const note = await pools.root.query(`insert into hdt_ticket_messages (ticket_id,org_id,author_id,author_type,body,is_internal)
    select ticket_id,org_id,$2,'staff','Служебное',true from hdt_tickets where ticket_id=$1 returning message_id`, [ticket.ticketId, f.l1.userId]);
  await expect(splitMessage(ctx, { ...input, message: note.rows[0].message_id })).rejects.toThrow();
  const result = await splitMessage(ctx, input);
  await expect(splitMessage(ctx, input)).rejects.toThrow();
  const { rows } = await pools.root.query(`select t.description, t.first_response_due_on, t.author_id = a.author_id and t.org_id=a.org_id and t.visibility=a.visibility as matched
    from hdt_tickets t join hdt_tickets a on a.ticket_id=$1 where t.number=$2`, [ticket.ticketId, result.number]);
  expect(rows[0].matched).toBe(true);
  expect(rows[0].first_response_due_on).not.toBeNull();
  expect(rows[0].description).toBe('Отдельно проверьте вторую отгрузку.');
  expect((await readTeam(ctx, result.number)).some((r) => r.target === ticket.number)).toBe(true);
});
