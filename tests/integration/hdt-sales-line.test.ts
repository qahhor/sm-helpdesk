import { expect, test } from 'vitest';
import { assignTicket, getAgentTicket, listQueue, postStaffMessage, setStatus, takeTicket, transferSales, transferToL2 } from '@/modules/hdt/api';
import { addWorkingMinutes, TASHKENT_DEFAULT } from '@/modules/hdt/sla';
import { staffCtx, staffWithRole } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// Линия и роль "Продажи" (EXT1-5, решение 0348; ответы владельца 12.12.2026): продажи ведут только обращения линии
// продаж, первая и вторая линия их не ведут, Customer Care и администратор ведут обе. Передача в продажи и обратно с
// пояснением, историей и журналом; срок первого ответа продаж 15 рабочих минут; продажи читают справку.

const row = (ticketId: string) =>
  pools.root.query(`select queue, assignee_id, status, created_on, first_response_due_on from hdt_tickets where ticket_id = $1`, [ticketId]).then((r) => r.rows[0]);
const transfers = (ticketId: string) =>
  pools.root
    .query(`select from_line, to_line, explanation, by_user, pickup_due_on, picked_up_by from hdt_ticket_line_transfers where ticket_id = $1 order by created_on, transfer_id`, [ticketId])
    .then((r) => r.rows);
const queueEvents = (ticketId: string) =>
  pools.root
    .query(`select payload from hdt_ticket_events where ticket_id = $1 and kind = 'queue' and actor_id is not null order by created_on, event_id`, [ticketId])
    .then((r) => r.rows.map((e) => e.payload).filter((p) => p.from !== undefined));
const audit = (ticketId: string) =>
  pools.root.query(`select action from hdc_audit_log where object_id = $1 order by created_on, audit_id`, [ticketId]).then((r) => r.rows.map((x) => x.action as string));
/** Обращение сразу в линии продаж: так его создаёт канал с профилем "Продажи". */
const intoSales = (ticketId: string) => pools.root.query(`update hdt_tickets set queue = 'sales', assignee_id = null where ticket_id = $1`, [ticketId]);
const versionOf = async (ctx: ReturnType<typeof staffCtx>, number: number) => {
  const view = await getAgentTicket(ctx, number);
  if (!view) throw new Error('обращение не найдено');
  return view.version;
};

test('поддержка передаёт в продажи с пояснением, продажи берут и отвечают, срок первого ответа 15 рабочих минут', async () => {
  const f = await seedTwoOrgs();
  const l1 = staffCtx(f.l1);
  const sales = staffCtx(await staffWithRole('sales'));
  const t = f.tickets.aOrg;
  await expect(transferSales(l1, { number: t.number, to: 'sales', explanation: '  ' })).rejects.toMatchObject({ code: 'invalid_input' });
  await transferSales(l1, { number: t.number, to: 'sales', explanation: 'Клиент спрашивает цену модуля склада' });
  const r = await row(t.ticketId);
  expect(r).toMatchObject({ queue: 'sales', assignee_id: null });
  expect(r.first_response_due_on.toISOString()).toBe(addWorkingMinutes(r.created_on, 15, TASHKENT_DEFAULT).toISOString());
  const [moved] = await transfers(t.ticketId);
  expect(moved).toMatchObject({ from_line: 'l1', to_line: 'sales', explanation: 'Клиент спрашивает цену модуля склада', by_user: f.l1.userId });
  expect(moved.pickup_due_on).toBeInstanceOf(Date);
  expect(await queueEvents(t.ticketId)).toEqual([{ from: 'l1', to: 'sales', explanation: 'Клиент спрашивает цену модуля склада' }]);
  expect(await audit(t.ticketId)).toContain('ticket.line_transferred');
  // Повторная передача в ту же линию отклоняется.
  await expect(transferSales(l1, { number: t.number, to: 'sales', explanation: 'Ещё раз' })).rejects.toMatchObject({ code: 'forbidden' });

  await takeTicket(sales, t.number);
  expect(await row(t.ticketId)).toMatchObject({ assignee_id: sales.actor.userId, status: 'in_progress' });
  // "Взято" отмечает продажа, а не вторая линия.
  expect((await transfers(t.ticketId))[0].picked_up_by).toBe(sales.actor.userId);
  const seenVersion = await versionOf(sales, t.number);
  expect(await postStaffMessage(sales, { number: t.number, body: 'Отправили предложение на почту', internal: false, seenVersion })).toEqual({ ok: true });

  // Продажи возвращают поддержке: первая линия, без исполнителя, с пояснением.
  await transferSales(sales, { number: t.number, to: 'l1', explanation: 'Клиент купил, нужна настройка' });
  expect(await row(t.ticketId)).toMatchObject({ queue: 'l1', assignee_id: null });
  expect((await transfers(t.ticketId)).map((x) => [x.from_line, x.to_line, x.by_user])).toEqual([
    ['l1', 'sales', f.l1.userId],
    ['sales', 'l1', sales.actor.userId],
  ]);
});

test('роль продаж не ведёт обращения поддержки, первая и вторая линия не ведут обращения продаж, care и admin ведут обе', async () => {
  const f = await seedTwoOrgs();
  const sales = staffCtx(await staffWithRole('sales'));
  const l1 = staffCtx(f.l1);
  const l2 = staffCtx(await staffWithRole('agent_l2'));
  const care = staffCtx(f.care);
  const support = f.tickets.aOrg;
  const lead = f.tickets.aMine;
  await intoSales(lead.ticketId);

  // Продажи и обращение поддержки: страница читается (история клиента), действия нет.
  expect(await getAgentTicket(sales, support.number)).not.toBeNull();
  const supportVersion = await versionOf(sales, support.number);
  await expect(takeTicket(sales, support.number)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(setStatus(sales, { number: support.number, to: 'in_progress' })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(postStaffMessage(sales, { number: support.number, body: 'Купите модуль', internal: false, seenVersion: supportVersion })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(transferSales(sales, { number: support.number, to: 'sales', explanation: 'Заберу' })).rejects.toMatchObject({ code: 'forbidden' });

  // Первая и вторая линия и обращение продаж.
  const leadVersion = await versionOf(l1, lead.number);
  for (const ctx of [l1, l2]) {
    await expect(takeTicket(ctx, lead.number)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(postStaffMessage(ctx, { number: lead.number, body: 'Отвечу сам', internal: true, seenVersion: leadVersion })).rejects.toMatchObject({ code: 'forbidden' });
  }
  await expect(transferToL2(l1, { number: lead.number, reason: 'other', checked: 'x', needed: 'y' })).rejects.toMatchObject({ code: 'forbidden' });

  // Исполнитель только из тех, кто ведёт линию: продажи не исполнители первой линии.
  await expect(assignTicket(l1, { number: support.number, assigneeId: sales.actor.userId })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(assignTicket(care, { number: lead.number, assigneeId: f.l1.userId })).rejects.toMatchObject({ code: 'invalid_input' });
  await takeTicket(care, lead.number);
  expect((await row(lead.ticketId)).assignee_id).toBe(care.actor.userId);
  await assignTicket(care, { number: lead.number, assigneeId: sales.actor.userId });
  expect((await row(lead.ticketId)).assignee_id).toBe(sales.actor.userId);

  // Права держит и база: в обход кода строки не меняются и ответ не пишется.
  const update = (role: 'sales' | 'agent_l1', ticketId: string) =>
    asActor(pools.app, { type: 'staff', userId: role === 'sales' ? sales.actor.userId : f.l1.userId, staffRole: role }, (c) => c.query(`update hdt_tickets set priority = 'p1' where ticket_id = $1`, [ticketId]));
  await expect(update('sales', support.ticketId)).rejects.toMatchObject({ code: '42501' });
  await expect(update('agent_l1', lead.ticketId)).rejects.toMatchObject({ code: '42501' });
  const insert = (role: 'sales' | 'agent_l1', userId: string, ticketId: string) =>
    asActor(pools.app, { type: 'staff', userId, staffRole: role }, (c) =>
      c.query(`insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal) values ($1, $2, $3, 'staff', 'Обход', true)`, [f.orgA.orgId, ticketId, userId]),
    );
  await expect(insert('sales', sales.actor.userId, support.ticketId)).rejects.toThrow();
  await expect(insert('agent_l1', f.l1.userId, lead.ticketId)).rejects.toThrow();
});

test('очереди по ролям: продажи видят только линию продаж, поддержка не видит её в своих очередях', async () => {
  const f = await seedTwoOrgs();
  const sales = staffCtx(await staffWithRole('sales'));
  const l1 = staffCtx(f.l1);
  const care = staffCtx(f.care);
  const lead = f.tickets.aMine;
  await intoSales(lead.ticketId);
  const numbers = async (ctx: ReturnType<typeof staffCtx>, queue: string) => (await listQueue(ctx, { queue, q: undefined })).items.map((item) => item.number);

  expect(await numbers(sales, 'sales')).toContain(lead.number);
  expect(await numbers(sales, 'all')).toContain(lead.number);
  expect(await numbers(sales, 'all')).not.toContain(f.tickets.aOrg.number);
  for (const queue of ['new', 'all', 'sales']) expect(await numbers(l1, queue), queue).not.toContain(lead.number);
  expect(await numbers(l1, 'all')).toContain(f.tickets.aOrg.number);
  // Customer Care видит обе линии.
  expect(await numbers(care, 'sales')).toContain(lead.number);
});

test('роль продаж читает все три пространства справки по умолчанию', async () => {
  const levels = await pools.root.query(
    `select s.code, m.level from hdk_space_members m join hdk_spaces s on s.space_id = m.space_id where s.is_default and m.role = 'sales' order by s.code`,
  );
  expect(levels.rows).toEqual([
    { code: 'clients', level: 1 },
    { code: 'help', level: 1 },
    { code: 'internal', level: 1 },
  ]);
});
