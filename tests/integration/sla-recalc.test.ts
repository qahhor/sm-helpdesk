import { afterEach, beforeEach, expect, test } from 'vitest';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { saveCalendar, saveHolidays, saveSlaPolicy } from '@/modules/hdr/api';
import { refreshTicketSla, setPriority, ticketsMinute } from '@/modules/hdt/api';
import { previewSlaRecalc, requestSlaRecalc, runSlaRecalcJob } from '@/modules/hdt/api/sla-recalc';
import { addWorkingDays, addWorkingMinutes, TASHKENT_DEFAULT, type WorkCalendar } from '@/modules/hdt/sla';
import { staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Пересчёт сроков открытых обращений по кнопке после правки графика и праздников (план HDR2, 0.3; уточняет решение
// 0032): обещанные минуты и дни остаются, меняется только календарь, на который они ложатся.

const SYSTEM = { type: 'system', job: 'tickets.sla_recalc' } as const;
const at = (local: string) => new Date(`${local.replace(' ', 'T')}:00+05:00`);
const NOW = at('2026-11-24 12:00');
/** Среда 25.11.2026 стала праздником. */
const HOLIDAY: WorkCalendar = { ...TASHKENT_DEFAULT, holidays: ['2026-11-25'] };

let f: Fixture;
let admin: ReturnType<typeof staffCtx>;
let queue: MemoryJobQueue;

beforeEach(async () => {
  f = await seedTwoOrgs();
  admin = staffCtx(f.adminStaff);
  queue = new MemoryJobQueue();
  setJobQueueForTests(queue);
  // Остальные обращения набора решены: в расчётах участвует только то, что тест открыл сам.
  await write(`update hdt_tickets set status = 'closed'`);
});
afterEach(() => setJobQueueForTests(null));

async function write(sqlText: string, params: unknown[] = []): Promise<void> {
  const client = await pools.root.connect();
  try {
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    await client.query(sqlText, params);
    await client.query('commit');
  } finally {
    client.release();
  }
}
/** Открытое обращение P3 (4 часа и 2 рабочих дня), созданное во вторник 24.11.2026 в 10:00, со сроками. */
async function open(ticketId: string, set = `status = 'in_progress'`): Promise<string> {
  await write(
    `update hdt_tickets set priority = 'p3', created_on = $2, first_response_due_on = null, resolution_due_on = null, sla_paused_on = null, sla_paused_minutes = 0,
       first_responded_on = null, first_response_breached_on = null, resolution_breached_on = null, ai_state = 'none' where ticket_id = $1`,
    [ticketId, at('2026-11-24 10:00')],
  );
  await write(`update hdt_tickets set ${set} where ticket_id = $1`, [ticketId]);
  await refreshTicketSla(SYSTEM, ticketId, NOW);
  return ticketId;
}
const row = (ticketId: string) =>
  pools.root
    .query(`select first_response_due_on as first, resolution_due_on as resolution, first_response_breached_on as breached, resolution_soon_on as soon, sla_paused_minutes as paused from hdt_tickets where ticket_id = $1`, [ticketId])
    .then((r) => r.rows[0] as { first: Date; resolution: Date; breached: Date | null; soon: Date | null; paused: number });
const holiday = () => saveHolidays(admin, { year: 2026, dates: ['2026-11-25'] });
const audit = () => pools.root.query(`select action, actor_type, actor_id, diff from hdc_audit_log where action like 'sla.recalc%' order by created_on, audit_id`).then((r) => r.rows);

test('новый праздник сдвигает срок открытого обращения, повторный пересчёт ничего не меняет', async () => {
  const id = await open(f.tickets.aOrg.ticketId);
  const before = await row(id);
  expect(before.resolution).toEqual(addWorkingDays(at('2026-11-24 10:00'), 2, TASHKENT_DEFAULT));
  expect(await previewSlaRecalc(admin, NOW)).toEqual({ checked: 1, changed: 0, late: 0, more: false });
  await holiday();
  // Сохранение праздников сроки не двигает (решение 0032), число затронутых видно до запуска.
  expect((await row(id)).resolution).toEqual(before.resolution);
  expect(await previewSlaRecalc(admin, NOW)).toEqual({ checked: 1, changed: 1, late: 0, more: false });
  expect(await runSlaRecalcJob(SYSTEM, { requestedBy: f.adminStaff.userId })).toEqual({ checked: 1, changed: 1 });
  const after = await row(id);
  expect(after.resolution).toEqual(addWorkingDays(at('2026-11-24 10:00'), 2, HOLIDAY));
  expect(after.first).toEqual(before.first);
  // Момент "срок скоро" взведён заново вместе со сроком.
  expect(after.soon!.getTime()).toBeGreaterThan(before.soon!.getTime());
  expect(await runSlaRecalcJob(SYSTEM, { requestedBy: f.adminStaff.userId })).toEqual({ checked: 1, changed: 0 });
  // Следующее событие обращения считает так же: пересчёт и обычный расчёт не расходятся.
  await refreshTicketSla(SYSTEM, id, NOW);
  expect((await row(id)).resolution).toEqual(after.resolution);
});

test('сроки приоритета, изменённые после создания обращения, пересчёт не применяет', async () => {
  const id = await open(f.tickets.aOrg.ticketId);
  await saveSlaPolicy(admin, { priority: 'p3', firstResponseMinutes: 60, resolutionDays: 5, clock: 'business' });
  expect((await previewSlaRecalc(admin, NOW)).changed).toBe(0);
  await holiday();
  await runSlaRecalcJob(SYSTEM, { requestedBy: null });
  expect(await row(id)).toMatchObject({ first: addWorkingMinutes(at('2026-11-24 10:00'), 240, HOLIDAY), resolution: addWorkingDays(at('2026-11-24 10:00'), 2, HOLIDAY) });
});

test('отметка нарушения остаётся, новое нарушение того же срока не создаётся', async () => {
  const id = await open(f.tickets.aOrg.ticketId);
  const due = (await row(id)).first;
  await ticketsMinute(SYSTEM, new Date(due.getTime() + 60_000));
  expect((await row(id)).breached).toEqual(due);
  await saveHolidays(admin, { year: 2026, dates: ['2026-11-24'] });
  await runSlaRecalcJob(SYSTEM, { requestedBy: null });
  const after = await row(id);
  expect(after.first.getTime()).toBeGreaterThan(due.getTime());
  expect(after.breached).toEqual(due);
  await ticketsMinute(SYSTEM, new Date(after.first.getTime() + 60_000));
  expect((await row(id)).breached).toEqual(due);
  expect((await pools.root.query(`select count(*)::int as n from hdt_ticket_events where ticket_id = $1 and kind = 'due' and payload->>'kind' = 'first_response'`, [id])).rows[0].n).toBe(1);
});

test('решённые и закрытые не меняются, срок уже данного первого ответа тоже', async () => {
  const resolved = await open(f.tickets.aOrg.ticketId);
  await write(`update hdt_tickets set status = 'resolved' where ticket_id = $1`, [resolved]);
  const answered = await open(f.tickets.aMine.ticketId, `status = 'in_progress', first_responded_on = '2026-11-24T11:00+05:00'`);
  const [before, first] = [await row(resolved), (await row(answered)).first];
  await saveHolidays(admin, { year: 2026, dates: ['2026-11-24', '2026-11-25'] });
  expect(await runSlaRecalcJob(SYSTEM, { requestedBy: null })).toEqual({ checked: 1, changed: 1 });
  expect(await row(resolved)).toEqual(before);
  expect((await row(answered)).first).toEqual(first);
});

test('минуты паузы сохраняются, свой срок линии продаж остаётся своим', async () => {
  const paused = await open(f.tickets.aOrg.ticketId, `status = 'in_progress', sla_paused_minutes = 90`);
  const sales = await open(f.tickets.aMine.ticketId, `status = 'in_progress', queue = 'sales'`);
  expect((await row(sales)).first).toEqual(addWorkingMinutes(at('2026-11-24 10:00'), 15, TASHKENT_DEFAULT));
  await saveHolidays(admin, { year: 2026, dates: ['2026-11-24', '2026-11-25'] });
  await runSlaRecalcJob(SYSTEM, { requestedBy: null });
  const cal: WorkCalendar = { ...TASHKENT_DEFAULT, holidays: ['2026-11-24', '2026-11-25'] };
  expect(await row(paused)).toMatchObject({ paused: 90, resolution: addWorkingMinutes(addWorkingDays(at('2026-11-24 10:00'), 2, cal), 90, cal) });
  expect((await row(sales)).first).toEqual(addWorkingMinutes(at('2026-11-24 10:00'), 15, cal));
});

test('предпросмотр называет обращения, у которых новый срок уже прошёл', async () => {
  await holiday();
  await open(f.tickets.aOrg.ticketId);
  // Срок решения с праздником 27.11 10:00. Праздник убрали: срок 26.11 10:00, а сейчас уже 26.11 15:00.
  await saveHolidays(admin, { year: 2026, dates: [] });
  await write(`update hdt_tickets set first_responded_on = '2026-11-24T11:00+05:00' where ticket_id = $1`, [f.tickets.aOrg.ticketId]);
  expect(await previewSlaRecalc(admin, at('2026-11-26 15:00'))).toEqual({ checked: 1, changed: 1, late: 1, more: false });
  expect((await previewSlaRecalc(admin, at('2026-11-26 09:00'))).late).toBe(0);
});

test('сменённый приоритет: пересчёт берёт сроки нового приоритета', async () => {
  const id = await open(f.tickets.aOrg.ticketId);
  await setPriority(staffCtx(f.l1), { number: f.tickets.aOrg.number, priority: 'p2', reason: 'Мешает работать' });
  await saveCalendar(admin, { timeZone: 'Asia/Tashkent', week: { ...TASHKENT_DEFAULT.week, 2: ['08:00', '12:00'] } });
  await runSlaRecalcJob(SYSTEM, { requestedBy: null });
  const cal: WorkCalendar = { ...TASHKENT_DEFAULT, week: { ...TASHKENT_DEFAULT.week, 2: ['08:00', '12:00'] } };
  expect((await row(id)).resolution).toEqual(addWorkingMinutes(at('2026-11-24 10:00'), 480, cal));
});

test('запуск ставит задачу и пишет журнал, итог пишет система; меняет только администратор со свежим входом', async () => {
  await open(f.tickets.aOrg.ticketId);
  await holiday();
  await requestSlaRecalc(admin);
  expect(queue.sent.filter((job) => job.name === 'tickets.sla_recalc')).toEqual([{ name: 'tickets.sla_recalc', data: { requestedBy: f.adminStaff.userId }, opts: undefined }]);
  await runSlaRecalcJob(SYSTEM, queue.sent.at(-1)!.data);
  expect(await audit()).toEqual([
    { action: 'sla.recalc_requested', actor_type: 'staff', actor_id: f.adminStaff.userId, diff: null },
    { action: 'sla.recalculated', actor_type: 'system', actor_id: null, diff: { requestedBy: f.adminStaff.userId, checked: 1, changed: 1 } },
  ]);
  const care = staffCtx(await staffWithRole('care'));
  await expect(previewSlaRecalc(care)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(requestSlaRecalc(care)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(requestSlaRecalc({ ...admin, freshAuthAt: null })).rejects.toMatchObject({ code: 'stale_session' });
  expect(queue.sent.filter((job) => job.name === 'tickets.sla_recalc')).toHaveLength(1);
});
