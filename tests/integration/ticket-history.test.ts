import { expect, test } from 'vitest';
import { searchTicketHistory, ticketsOfOrg } from '@/modules/hdt/api/history';
import { personCard } from '@/modules/hdh/api/history';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';
import { seedChannelTicket } from './helpers/history';
import { seedTwoOrgs } from './isolation/fixture';

test('SRCH1: 21-е обращение в организации и у участника, поиск до границы страницы', async () => {
  const f = await seedTwoOrgs();
  const staff = staffCtx(f.l1);
  const orgId = f.orgA.orgId;
  const userId = f.aUser.userId;
  const old = await seedChannelTicket({ orgId, authorId: userId, title: 'Сверка кассы 007', source: 'telegram' });
  // Одна дата для всей порции. Продолжение обязано учитывать и номер.
  await pools.root.query(`insert into hdt_tickets (org_id,author_id,type,impact,priority,visibility,title,description,locale,source)
    select $1, $2, 'question', 'minor', 'p3', 'private', 'Сверка заказа ' || i, 'SUP-' || $3::text, 'ru', 'chat'
    from generate_series(1, 20) i`, [orgId, userId, old.number]);
  const person = await personCard(staff, { orgId, userId });
  const org = await ticketsOfOrg(staff, orgId);
  for (const user of [undefined, userId]) {
    const scope = { orgId, userId: user };
    const first = user ? person!.tickets : org.rows;
    expect(first).toHaveLength(20);
    expect(first.map(row => row.number)).not.toContain(old.number);
    for (const q of ['кассы', 'rfccs', '007', '  sup-' + old.number, String(old.number)]) {
      const result = await searchTicketHistory(staff, { ...scope, q, status: 'new', source: 'telegram' });
      expect(result.rows.map(row => row.number), q).toEqual([old.number]);
      expect(result.hasMore).toBe(false);
    }
    expect((await searchTicketHistory(staff, { ...scope, q: 'кассы', source: 'chat' })).rows).toEqual([]);
    expect((await searchTicketHistory(staff, { ...scope, q: 'кассы', status: 'closed' })).rows).toEqual([]);
    const found = await searchTicketHistory(staff, { ...scope, q: 'сверка' });
    expect(found.hasMore).toBe(true);
    expect(found.rows).toEqual(first);
    const before = found.next;
    expect(before).toBeDefined();
    for (const change of [{ q: 'заказ' }, { status: 'new' }, { source: 'chat' }, { userId: user ? undefined : userId }]) {
      await expect(searchTicketHistory(staff, { ...scope, q: 'сверка', before, ...change })).rejects.toMatchObject({ code: 'invalid_input' });
    }
    await expect(searchTicketHistory(staffCtx(f.care), { ...scope, q: 'сверка', before })).rejects.toMatchObject({ code: 'invalid_input' });
    const next = await searchTicketHistory(staff, { ...scope, q: 'сверка', before });
    expect(next.rows.map(row => row.number)).toEqual([old.number]);
    expect(next.hasMore).toBe(false);
  }
});

test('SRCH1: проверка участника в организации и подписки, без поиска по имени и без чужих строк', async () => {
  const f = await seedTwoOrgs();
  const staff = staffCtx(f.l1);
  const scope = { orgId: f.orgA.orgId, userId: f.aUser.userId };
  const q = 'SUP-' + f.tickets.aPrivate.number;
  expect((await searchTicketHistory(staff, { ...scope, q })).rows).toEqual([]);
  await pools.root.query(`insert into hdt_ticket_watchers (org_id, ticket_id, user_id, source) values ($1, $2, $3, 'manual')`,
    [scope.orgId, f.tickets.aPrivate.ticketId, scope.userId]);
  expect((await searchTicketHistory(staff, { ...scope, q })).rows.map(row => row.number)).toEqual([f.tickets.aPrivate.number]);
  expect((await searchTicketHistory(staff, { orgId: scope.orgId, q: 'SUP-' + f.tickets.bOrg.number })).rows).toEqual([]);
  await expect(searchTicketHistory(staff, { ...scope, userId: f.bUser.userId })).rejects.toMatchObject({ code: 'not_found' });
  await expect(searchTicketHistory(staff, { ...scope, orgIds: null })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(searchTicketHistory(staff, { ...scope, q: 'а'.repeat(121) })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(searchTicketHistory(staff, { ...scope, source: 'fake' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(searchTicketHistory(await clientCtx(f.aAdmin) as never, scope)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(searchTicketHistory(staffCtx(await staffWithRole('agent_bot')), scope)).rejects.toMatchObject({ code: 'forbidden' });
});
