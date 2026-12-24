import { afterEach, beforeEach, expect, test } from 'vitest';
import { saveSlaPolicy } from '@/modules/hdr/api';
import { getPickupBreakdown, readTimings, refreshTicketSla, saveTimings, takeTicket, ticketsMinute, transferToL2 } from '@/modules/hdt/api';
import { chatsBoard } from '@/modules/hdt/api/chats-board';
import { serviceReview } from '@/modules/hdt/api/service-review';
import { readSoonNotice } from '@/modules/hdt/api/timings';
import { staffCtx, staffWithRole } from './helpers/auth';
import { drainAutomation, seedBuiltinRules } from './helpers/automation';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// План HDR2, 1.3 (FR-SLA-06, FR-LINE-06; решение 0666): "срок скоро" определён один раз, исполнитель узнаёт о близком и
// нарушенном сроке, просрочка "взять в работу" отмечается один раз и приходит руководителю линии.

const SYSTEM = { type: 'system', job: 'tickets.minute' } as const;
const MINUTE = 60_000;
const NOTE = { reason: 'suspected_bug', checked: 'Проверено по памятке', needed: 'Посмотреть журнал сервера', checklist: [] };
const TIMINGS = { waitingReminderDays: 3, autocloseResolvedDays: 5, autocloseWaitingDays: 7, updateIntervalDays: 5 };
let f: Fixture;

beforeEach(async () => {
  f = await seedTwoOrgs();
  await seedBuiltinRules();
  // Круглосуточно: проверки не зависят от времени запуска. Первый ответ P2 60 минут, P1 15 минут.
  await saveSlaPolicy(staffCtx(f.adminStaff), { priority: 'p2', firstResponseMinutes: 60, resolutionMinutes: 480, clock: '24x7' });
  await saveSlaPolicy(staffCtx(f.adminStaff), { priority: 'p1', firstResponseMinutes: 15, resolutionMinutes: 240, clock: '24x7' });
});
afterEach(async () => {
  await pools.root.query(`delete from hdr_sla_policies`);
  await pools.root.query(`delete from hdc_settings where code like 'sla.%' or code like 'notify.%' or code like 'tickets.autoclose%'`);
});

/** Обращение P2, созданное столько минут назад, со сроками по этому моменту. */
async function aged(minutes: number, assigneeId: string | null = f.l1.userId) {
  const t = f.tickets.aOrg;
  const now = new Date();
  const client = await pools.root.connect();
  try {
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    await client.query(`update hdt_tickets set priority = 'p2', status = 'in_progress', assignee_id = $2, created_on = $3, first_responded_on = null where ticket_id = $1`, [
      t.ticketId, assigneeId, new Date(now.getTime() - minutes * MINUTE),
    ]);
    await client.query('commit');
  } finally {
    client.release();
  }
  await refreshTicketSla(SYSTEM, t.ticketId, now);
  return { ...t, now };
}
const notices = (userId: string, kind: string, ticketId: string) =>
  pools.root.query(`select payload from hdn_notifications where user_id = $1 and kind = $2 and ticket_id = $3 order by created_on`, [userId, kind, ticketId]).then((r) => r.rows.map((row) => row.payload));
const mails = (ticketId: string, template: string) =>
  pools.root.query(`select recipient_user_id, payload from hdn_outbox where ticket_id = $1 and template = $2 order by created_on, outbox_id`, [ticketId, template]).then((r) => r.rows.map((row) => [row.recipient_user_id, row.payload.kind]));

test('срок скоро: исполнителю одно уведомление в портале, без письма; у обращения без исполнителя уведомлять некого', async () => {
  const t = await aged(50);
  await ticketsMinute(SYSTEM, t.now);
  await ticketsMinute(SYSTEM, new Date(t.now.getTime() + MINUTE));
  await drainAutomation();
  expect(await notices(f.l1.userId, 'sla_soon', t.ticketId)).toEqual([expect.objectContaining({ number: t.number, breach: 'first_response' })]);
  expect(await mails(t.ticketId, 'staff_breach')).toEqual([]);

  await pools.root.query(`delete from hdn_notifications`);
  const free = await aged(50, null);
  await ticketsMinute(SYSTEM, free.now);
  expect((await pools.root.query(`select 1 from hdn_notifications where kind = 'sla_soon' and ticket_id = $1`, [free.ticketId])).rows).toEqual([]);
});

test('выключатель "срок скоро" хранится вместе со сроками напоминаний и отключает уведомление', async () => {
  const admin = staffCtx(f.adminStaff);
  expect(await readSoonNotice(admin)).toBe(true);
  await saveTimings(admin, { ...TIMINGS, notifySoon: false });
  expect(await readSoonNotice(admin)).toBe(false);
  // Прежний вызов без выключателя его не трогает.
  await saveTimings(admin, TIMINGS);
  expect(await readSoonNotice(admin)).toBe(false);
  expect(await readTimings(admin)).toEqual(TIMINGS);
  await expect(readSoonNotice(staffCtx(f.care))).rejects.toMatchObject({ code: 'forbidden' });
  const t = await aged(50);
  await ticketsMinute(SYSTEM, t.now);
  expect(await notices(f.l1.userId, 'sla_soon', t.ticketId)).toEqual([]);
});

test('срок нарушен: уведомление исполнителю и руководителю линии; один человек в двух ролях получает одно', async () => {
  await pools.root.query(`update hdu_staff set is_lead = (user_id = $1)`, [f.l1.userId]);
  const other = await staffWithRole('agent_l1');
  const t = await aged(70, other.userId);
  await ticketsMinute(SYSTEM, t.now);
  await drainAutomation();
  for (const userId of [f.l1.userId, other.userId]) expect(await notices(userId, 'sla_breach', t.ticketId)).toHaveLength(1);
  expect((await mails(t.ticketId, 'staff_breach')).sort()).toEqual([[f.l1.userId, 'first_response'], [other.userId, 'first_response']].sort());

  await pools.root.query(`update hdt_tickets set assignee_id = $2, resolution_due_on = now() - interval '1 minute' where ticket_id = $1`, [t.ticketId, f.l1.userId]);
  await ticketsMinute(SYSTEM, new Date());
  await drainAutomation();
  expect(await notices(f.l1.userId, 'sla_breach', t.ticketId)).toHaveLength(2);
  expect(await notices(other.userId, 'sla_breach', t.ticketId)).toHaveLength(1);
});

test('сводка "Сейчас" считает "скоро" так же, как метка очереди: доля рабочего времени, а не 30 минут', async () => {
  const care = staffCtx(f.care);
  const listed = async () => (await serviceReview(care, { live: 'soon' })).details.map((row) => row.number);
  // Осталось 20 минут из 60: больше 20%, прежний счётчик "до 30 минут" такое обращение показывал.
  let t = await aged(40);
  expect(await listed()).not.toContain(t.number);
  // Осталось 8 минут из 60.
  t = await aged(52);
  expect(await listed()).toContain(t.number);
  // Событие "скоро" уже записано, срок по-прежнему близок.
  await ticketsMinute(SYSTEM, new Date());
  const review = await serviceReview(care, { live: 'soon' });
  expect(review.details.map((row) => row.number)).toContain(t.number);
  expect(review.current.soon).toBe(review.details.length);
});

test('живой чат несёт момент "скоро", посчитанный по рабочему времени', async () => {
  const t = await aged(10);
  await pools.root.query(`update hdt_tickets set mode = 'live' where ticket_id = $1`, [t.ticketId]);
  const row = (await chatsBoard(staffCtx(f.l1))).mine.find((item) => item.number === t.number);
  const due = row!.firstResponseDueOn!.getTime();
  expect(due - row!.soonOn!.getTime()).toBeGreaterThan(9 * MINUTE);
  expect(due - row!.soonOn!.getTime()).toBeLessThanOrEqual(12 * MINUTE);
});

test('не взято в работу в срок: одна отметка, запись истории и уведомление руководителю второй линии', async () => {
  const lead = await staffWithRole('agent_l2');
  await pools.root.query(`update hdu_staff set is_lead = (user_id = $1)`, [lead.userId]);
  const t = await aged(0);
  await transferToL2(staffCtx(f.l1), { number: t.number, ...NOTE });
  const at = async () => (await pools.root.query(`select pickup_breached_on from hdt_tickets where ticket_id = $1`, [t.ticketId])).rows[0].pickup_breached_on as Date | null;
  await ticketsMinute(SYSTEM, new Date(Date.now() + 50 * MINUTE));
  expect(await at()).toBeNull();
  // Приоритет подняли: срок "взять в работу" 15 минут, как на карточке обращения.
  await pools.root.query(`update hdt_tickets set priority = 'p1' where ticket_id = $1`, [t.ticketId]);
  for (const minutes of [50, 51]) await ticketsMinute(SYSTEM, new Date(Date.now() + minutes * MINUTE));
  expect(await at()).toBeInstanceOf(Date);
  expect(await notices(lead.userId, 'pickup_overdue', t.ticketId)).toHaveLength(1);
  expect((await mails(t.ticketId, 'staff_breach')).filter(([, kind]) => kind === 'pickup')).toEqual([[lead.userId, 'pickup']]);
  const events = await pools.root.query(`select is_internal, payload from hdt_ticket_events where ticket_id = $1 and kind = 'due' and payload->>'kind' = 'pickup'`, [t.ticketId]);
  expect(events.rows).toEqual([{ is_internal: true, payload: { kind: 'pickup', line: 'l2' } }]);
});

test('взято в срок: просрочки нет; давняя просрочка отмечается без уведомления', async () => {
  const lead = await staffWithRole('agent_l2');
  await pools.root.query(`update hdu_staff set is_lead = (user_id = $1)`, [lead.userId]);
  const t = await aged(0);
  await transferToL2(staffCtx(f.l1), { number: t.number, ...NOTE });
  await takeTicket(staffCtx(lead), t.number);
  await ticketsMinute(SYSTEM, new Date(Date.now() + 90 * MINUTE));
  expect(await notices(lead.userId, 'pickup_overdue', t.ticketId)).toEqual([]);

  const old = await aged(0, null);
  await pools.root.query(`update hdt_tickets set queue = 'l1' where ticket_id = $1`, [old.ticketId]);
  await transferToL2(staffCtx(f.l1), { number: old.number, ...NOTE });
  await ticketsMinute(SYSTEM, new Date(Date.now() + 3 * 24 * 60 * MINUTE));
  expect((await pools.root.query(`select pickup_breached_on is not null as marked from hdt_tickets where ticket_id = $1`, [old.ticketId])).rows).toEqual([{ marked: true }]);
  expect(await notices(lead.userId, 'pickup_overdue', old.ticketId)).toEqual([]);
});

test('показатель "взято в срок" по линиям: ожидающие своего срока не считаются', async () => {
  await pools.root.query(`delete from hdt_ticket_line_transfers`);
  const insert = (due: number, taken: number | null) =>
    pools.root.query(
      `insert into hdt_ticket_line_transfers (ticket_id, from_line, to_line, reason_code, checked, needed, by_user, pickup_due_on, picked_up_on, picked_up_by)
       values ($1, 'l1', 'l2', 'other', 'а', 'б', $2, now() + make_interval(mins => $3), now() + make_interval(mins => $4), case when $4::int is null then null else $2::uuid end)`,
      [f.tickets.aOrg.ticketId, f.l1.userId, due, taken],
    );
  await insert(-10, -20);
  await insert(-20, -10);
  await insert(-30, null);
  await pools.root.query(`update hdt_tickets set queue = 'l2', status = 'in_progress' where ticket_id = $1`, [f.tickets.aOrg.ticketId]);
  const view = await getPickupBreakdown(staffCtx(f.care), { period: '7' }, new Date());
  expect(view.items).toEqual([{ line: 'l2', total: 3, missed: 2, percent: 33.3 }]);
  await insert(60, null);
  // Последняя передача ждёт своего срока, а прежнюю невзятую сменила новая: обе в счёт не идут.
  expect((await getPickupBreakdown(staffCtx(f.care), { period: '7' }, new Date())).items).toEqual([{ line: 'l2', total: 2, missed: 1, percent: 50 }]);
  await expect(getPickupBreakdown(staffCtx(f.l1), { period: '7' })).rejects.toMatchObject({ code: 'forbidden' });
});
