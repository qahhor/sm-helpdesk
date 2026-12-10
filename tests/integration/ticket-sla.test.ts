import { expect, test } from 'vitest';
import { withActor } from '@/db/with-actor';
import { saveCalendar, saveHolidays, saveSlaPolicy } from '@/modules/hdr/api';
import { createTicket, getAgentTicket, getTicket, listQueue, needsSlaRefresh, refreshTicketSla, replyToTicket } from '@/modules/hdt/api';
import { holidaysReminderTx } from '@/modules/hdt/core/housekeeping';
import { refreshSla } from '@/modules/hdt/core/sla';
import { addWorkingDays, addWorkingMinutes, TASHKENT_DEFAULT } from '@/modules/hdt/sla';
import { clientCtx, staffCtx } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// Сроки обращения и пауза (ТЗ: 7.4, FR-SLA-03, FR-SLA-05, FR-SLA-08, таблица 11.7; план M3, задача 3).

const SYSTEM = { type: 'system', job: 'test' } as const;
const at = (local: string) => new Date(`${local.replace(' ', 'T')}:00+05:00`);
const sla = (ticketId: string) =>
  pools.root
    .query(
      `select first_response_due_on, resolution_due_on, sla_paused_on, sla_paused_minutes, created_on from hdt_tickets where ticket_id = $1`,
      [ticketId],
    )
    .then((r) => r.rows[0] as { first_response_due_on: Date | null; resolution_due_on: Date | null; sla_paused_on: Date | null; sla_paused_minutes: number; created_on: Date });

/** Без триггеров служебных колонок: обращение и события в заданное время. */
async function rewrite(sqlText: string, params: unknown[]): Promise<void> {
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
const statusEvent = (f: { orgA: { orgId: string } }, ticketId: string, from: string, to: string, when: Date) =>
  rewrite(
    `insert into hdt_ticket_events (org_id, ticket_id, kind, actor_type, payload, created_on) values ($1, $2, 'status', 'staff', $3, $4)`,
    [f.orgA.orgId, ticketId, JSON.stringify({ from, to }), when],
  );

test('обращение клиента получает сроки сразу после создания', async () => {
  const f = await seedTwoOrgs();
  const { number } = await createTicket(await clientCtx(f.aUser), { description: 'Не проводится накладная', type: 'bug', impact: 'major', locale: 'ru', attachmentIds: [] });
  const id = (await pools.root.query(`select ticket_id from hdt_tickets where number = $1`, [number])).rows[0].ticket_id as string;
  const row = await sla(id);
  // P2: первый ответ 1 час, решение 8 часов рабочего времени от создания.
  expect(row.first_response_due_on?.toISOString()).toBe(addWorkingMinutes(row.created_on, 60, TASHKENT_DEFAULT).toISOString());
  expect(row.resolution_due_on?.toISOString()).toBe(addWorkingMinutes(row.created_on, 480, TASHKENT_DEFAULT).toISOString());
});

test('агент сменил P3 на P1: сроки пересчитаны от момента создания по правилам P1', async () => {
  const f = await seedTwoOrgs();
  const id = f.tickets.aOrg.ticketId;
  await rewrite(`update hdt_tickets set priority = 'p3', created_on = $2 where ticket_id = $1`, [id, at('2026-11-24 10:00')]);
  await refreshTicketSla(SYSTEM, id, at('2026-11-24 10:05'));
  expect((await sla(id)).resolution_due_on?.toISOString()).toBe(addWorkingDays(at('2026-11-24 10:00'), 2, TASHKENT_DEFAULT).toISOString());
  await pools.root.query(`update hdt_tickets set priority = 'p1' where ticket_id = $1`, [id]);
  await refreshTicketSla(SYSTEM, id, at('2026-11-24 10:20'));
  const row = await sla(id);
  expect(row.first_response_due_on?.toISOString()).toBe(at('2026-11-24 10:15').toISOString());
  expect(row.resolution_due_on?.toISOString()).toBe(at('2026-11-24 13:00').toISOString());
});

test('пауза "Ждём вашего ответа": срок решения сдвигается на рабочие минуты паузы', async () => {
  const f = await seedTwoOrgs();
  const id = f.tickets.aOrg.ticketId;
  // P3, создано во вторник в 10:00: решение в четверг 10:00. Ждали клиента с 11:00 до 13:00, это 2 рабочих часа.
  await rewrite(`update hdt_tickets set priority = 'p3', status = 'waiting_customer', created_on = $2 where ticket_id = $1`, [id, at('2026-11-24 10:00')]);
  await statusEvent(f, id, 'in_progress', 'waiting_customer', at('2026-11-24 11:00'));
  await refreshTicketSla(SYSTEM, id, at('2026-11-24 11:01'));
  expect((await sla(id)).sla_paused_on?.toISOString()).toBe(at('2026-11-24 11:00').toISOString());
  await pools.root.query(`update hdt_tickets set status = 'in_progress' where ticket_id = $1`, [id]);
  await statusEvent(f, id, 'waiting_customer', 'in_progress', at('2026-11-24 13:00'));
  // Задача досчитала через несколько минут: пауза считается по времени события, а не по времени досчёта.
  await refreshTicketSla(SYSTEM, id, at('2026-11-24 13:04'));
  const row = await sla(id);
  expect(row.sla_paused_on).toBeNull();
  expect(row.sla_paused_minutes).toBe(120);
  expect(row.resolution_due_on?.toISOString()).toBe(at('2026-11-26 12:00').toISOString());
});

test('ответ клиента выводит из паузы сразу после фиксации, без участия сотрудника', async () => {
  const f = await seedTwoOrgs();
  const id = f.tickets.aOrg.ticketId;
  await pools.root.query(`update hdt_tickets set status = 'waiting_customer' where ticket_id = $1`, [id]);
  await refreshTicketSla(SYSTEM, id);
  expect((await sla(id)).sla_paused_on).not.toBeNull();
  await replyToTicket(await clientCtx(f.aUser), { number: f.tickets.aOrg.number, body: 'Период один месяц', attachmentIds: [] });
  const row = await sla(id);
  expect(row.sla_paused_on).toBeNull();
  expect(row.resolution_due_on).not.toBeNull();
});

test('пересчёт после действия клиента не прошёл: needsSlaRefresh находит обращение', async () => {
  const f = await seedTwoOrgs();
  // Обращения набора созданы без сроков: как будто досчёт после фиксации не прошёл.
  const found = await needsSlaRefresh(SYSTEM, 100);
  expect(found).toEqual(expect.arrayContaining([f.tickets.aOrg.ticketId, f.tickets.bOrg.ticketId]));
  await refreshTicketSla(SYSTEM, f.tickets.aOrg.ticketId);
  expect(await needsSlaRefresh(SYSTEM, 100)).not.toContain(f.tickets.aOrg.ticketId);
  // Пауза осталась от "Ждём вашего ответа", а статус уже другой: тоже досчёт.
  await pools.root.query(`update hdt_tickets set sla_paused_on = now() where ticket_id = $1`, [f.tickets.aOrg.ticketId]);
  expect(await needsSlaRefresh(SYSTEM, 100)).toContain(f.tickets.aOrg.ticketId);
});

test('администратор сменил календарь: сроки открытого обращения не сдвинулись до его следующего события', async () => {
  const f = await seedTwoOrgs();
  const id = f.tickets.aOrg.ticketId;
  await refreshTicketSla(SYSTEM, id);
  const before = await sla(id);
  await saveCalendar(staffCtx(f.adminStaff), { timeZone: 'Asia/Tashkent', week: { 0: ['00:00', '23:59'], 1: ['00:00', '23:59'], 2: null, 3: null, 4: null, 5: null, 6: null } });
  expect(await sla(id)).toEqual(before);
  await pools.root.query(`delete from hdr_business_calendars`);
});

test('клиент не может записать колонки сроков (42501)', async () => {
  const f = await seedTwoOrgs();
  // Сроки уже посчитаны: "сделать пустым" это изменение, а не то же значение.
  await refreshTicketSla(SYSTEM, f.tickets.aOrg.ticketId);
  for (const change of [`resolution_due_on = now() + interval '1 year'`, `first_response_due_on = null`, `sla_paused_minutes = 100000`, `sla_paused_on = now()`])
    await expect(
      asActor(pools.app, f.aUser.actor, (c) => c.query(`update hdt_tickets set ${change} where ticket_id = $1`, [f.tickets.aOrg.ticketId])),
      change,
    ).rejects.toThrow(/нельзя/);
});

test('страница клиента: "Ответим до" до первого ответа, срок решения после, ничего на ходу клиента', async () => {
  const f = await seedTwoOrgs();
  const ctx = await clientCtx(f.aUser);
  const id = f.tickets.aOrg.ticketId;
  await refreshTicketSla(SYSTEM, id);
  const row = await sla(id);
  expect((await getTicket(ctx, String(f.tickets.aOrg.number)))?.nextReply).toEqual({ kind: 'first_response', at: row.first_response_due_on, timeZone: 'Asia/Tashkent', late: false });
  await pools.root.query(`update hdt_tickets set first_responded_on = now(), status = 'in_progress' where ticket_id = $1`, [id]);
  expect((await getTicket(ctx, String(f.tickets.aOrg.number)))?.nextReply).toEqual({ kind: 'resolution', at: row.resolution_due_on, timeZone: 'Asia/Tashkent', late: false });
  await pools.root.query(`update hdt_tickets set status = 'waiting_customer' where ticket_id = $1`, [id]);
  expect((await getTicket(ctx, String(f.tickets.aOrg.number)))?.nextReply).toBeNull();
});

test('страница клиента после срока: обещание помечено прошедшим, время клиенту не показывается (аудит 06.12.2026, С2; решение 0281)', async () => {
  const f = await seedTwoOrgs();
  const ctx = await clientCtx(f.aUser);
  const id = f.tickets.aOrg.ticketId;
  await refreshTicketSla(SYSTEM, id);
  await pools.root.query(`update hdt_tickets set first_response_due_on = now() - interval '1 minute' where ticket_id = $1`, [id]);
  expect((await getTicket(ctx, String(f.tickets.aOrg.number)))?.nextReply).toMatchObject({ kind: 'first_response', late: true });
  await pools.root.query(`update hdt_tickets set first_responded_on = now(), status = 'in_progress', resolution_due_on = now() - interval '1 minute' where ticket_id = $1`, [id]);
  expect((await getTicket(ctx, String(f.tickets.aOrg.number)))?.nextReply).toMatchObject({ kind: 'resolution', late: true });
});

test('рабочее место: "нарушен" только после наступления срока, а не при нуле рабочих минут (аудит 06.12.2026, С1)', async () => {
  const f = await seedTwoOrgs();
  const id = f.tickets.aOrg.ticketId;
  const l1 = staffCtx(f.l1);
  await refreshTicketSla(SYSTEM, id);
  await pools.root.query(`update hdt_tickets set first_response_due_on = now() + interval '1 day' where ticket_id = $1`, [id]);
  const row = (await listQueue(l1, { queue: 'all' })).items.find((item) => item.number === f.tickets.aOrg.number);
  expect(row?.overdue).toBe(false);
  expect((await getAgentTicket(l1, f.tickets.aOrg.number))?.sla.overdue).toBe(false);
  await pools.root.query(`update hdt_tickets set first_response_due_on = now() - interval '1 minute' where ticket_id = $1`, [id]);
  expect((await listQueue(l1, { queue: 'all' })).items.find((item) => item.number === f.tickets.aOrg.number)?.overdue).toBe(true);
  expect((await getAgentTicket(l1, f.tickets.aOrg.number))?.sla.overdue).toBe(true);
});

test('перенос выходного: обращение субботы получает срок с учётом рабочего воскресенья (UX3, аудит С6)', async () => {
  const f = await seedTwoOrgs();
  const id = f.tickets.aOrg.ticketId;
  await saveHolidays(staffCtx(f.adminStaff), { year: 2026, dates: [], special: { '2026-11-29': ['09:00', '17:00'] } });
  // P2, создано в субботу 16:30: 30 минут субботы и 30 минут рабочего воскресенья.
  await rewrite(`update hdt_tickets set priority = 'p2', created_on = $2 where ticket_id = $1`, [id, at('2026-11-28 16:30')]);
  await refreshTicketSla(SYSTEM, id, at('2026-11-28 16:31'));
  expect((await sla(id)).first_response_due_on?.toISOString()).toBe(at('2026-11-29 09:30').toISOString());
  await pools.root.query(`delete from hdr_business_calendars`);
});

test('смена приоритета на паузе: минуты до смены по календарю прежнего приоритета, после по новому (аудит 06.12.2026, С4)', async () => {
  const f = await seedTwoOrgs();
  const id = f.tickets.aOrg.ticketId;
  // P1 круглосуточно, P2 по рабочему времени (Пн-Пт 08:00-20:00).
  await saveSlaPolicy(staffCtx(f.adminStaff), { priority: 'p1', firstResponseMinutes: 15, resolutionMinutes: 180, clock: '24x7' });
  try {
    // P1, создано во вторник 10:00; ждём клиента с 18:00.
    await rewrite(`update hdt_tickets set priority = 'p1', status = 'waiting_customer', created_on = $2 where ticket_id = $1`, [id, at('2026-11-24 10:00')]);
    await statusEvent(f, id, 'in_progress', 'waiting_customer', at('2026-11-24 18:00'));
    await refreshTicketSla(SYSTEM, id, at('2026-11-24 18:01'));
    expect((await sla(id)).sla_paused_on?.toISOString()).toBe(at('2026-11-24 18:00').toISOString());
    // В 22:00 приоритет понизили до P2: четыре часа паузы прошли по круглосуточному календарю P1.
    await withActor(SYSTEM, (tx) => refreshSla(tx, id, at('2026-11-24 22:00'), { priority: 'p2' }));
    const changed = await sla(id);
    expect(changed.sla_paused_minutes).toBe(240);
    expect(changed.sla_paused_on?.toISOString()).toBe(at('2026-11-24 22:00').toISOString());
    // Клиент ответил в среду в 09:00: дальше пауза по рабочему календарю P2, это час с 08:00 до 09:00.
    await pools.root.query(`update hdt_tickets set status = 'in_progress' where ticket_id = $1`, [id]);
    await statusEvent(f, id, 'waiting_customer', 'in_progress', at('2026-11-25 09:00'));
    await refreshTicketSla(SYSTEM, id, at('2026-11-25 09:01'));
    const row = await sla(id);
    expect(row.sla_paused_on).toBeNull();
    // Прежний расчёт взял бы весь отрезок 18:00-09:00 по календарю P2: 2 часа вторника и час среды, 180 минут.
    expect(row.sla_paused_minutes).toBe(240 + 60);
    expect(row.resolution_due_on?.toISOString()).toBe(addWorkingMinutes(addWorkingMinutes(at('2026-11-24 10:00'), 480, TASHKENT_DEFAULT), 300, TASHKENT_DEFAULT).toISOString());
    // Смена приоритета вне паузы минуты паузы не трогает.
    await withActor(SYSTEM, (tx) => refreshSla(tx, id, at('2026-11-25 10:00'), { priority: 'p3' }));
    expect((await sla(id)).sla_paused_minutes).toBe(300);
  } finally {
    await pools.root.query(`delete from hdr_sla_policies`);
  }
});

test('подсветка "скоро" в очереди и на странице от того же начала, что событие правил: от передачи помощником (аудит 06.12.2026, С4)', async () => {
  const f = await seedTwoOrgs();
  const id = f.tickets.aOrg.ticketId;
  const number = f.tickets.aOrg.number;
  const l1 = staffCtx(f.l1);
  // P2 круглосуточно: проверка не зависит от времени запуска теста. Первый ответ 60 минут.
  await saveSlaPolicy(staffCtx(f.adminStaff), { priority: 'p2', firstResponseMinutes: 60, resolutionMinutes: 480, clock: '24x7' });
  try {
    const phases = async () => ({
      queue: (await listQueue(l1, { queue: 'all' })).items.find((item) => item.number === number)?.slaPhase,
      ticket: (await getAgentTicket(l1, number))?.sla.phase,
    });
    const soonOn = async () =>
      (await pools.root.query(`select first_response_soon_on from hdt_tickets where ticket_id = $1`, [id])).rows[0].first_response_soon_on as Date | null;
    // Создано три дня назад, помощник передал 10 минут назад: до срока 50 минут из 60, срок не близок.
    const now = Date.now();
    await rewrite(
      // Момент передачи есть только у переданного помощником обращения (ограничение hdt_tickets_c18).
      `update hdt_tickets set priority = 'p2', status = 'in_progress', ai_state = 'handed_off', created_on = $2, ai_handoff_on = $3, first_responded_on = null where ticket_id = $1`,
      [id, new Date(now - 3 * 86_400_000), new Date(now - 10 * 60_000)],
    );
    await refreshTicketSla(SYSTEM, id, new Date(now));
    // Событие правил ждёт момента "скоро" впереди; подсветка тоже спокойная. От создания было бы 50 минут из 4370,
    // меньше 20%: прежний расчёт подсвечивал "скоро" сразу после передачи.
    expect((await soonOn())?.getTime()).toBeGreaterThan(Date.now());
    expect(await phases()).toEqual({ queue: 'calm', ticket: 'calm' });
    // Передал 55 минут назад: осталось 5 минут из 60, меньше 20%. Момент события наступил, подсветка "скоро".
    await rewrite(`update hdt_tickets set ai_handoff_on = $2 where ticket_id = $1`, [id, new Date(now - 55 * 60_000)]);
    await refreshTicketSla(SYSTEM, id, new Date(now));
    expect((await soonOn())?.getTime()).toBeLessThanOrEqual(Date.now());
    expect(await phases()).toEqual({ queue: 'soon', ticket: 'soon' });
  } finally {
    await pools.root.query(`delete from hdr_sla_policies`);
  }
});

test('напоминание о праздниках следующего года: декабрь по поясу календаря, а не по Ташкенту (аудит 06.12.2026, С8)', async () => {
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  const week = { 0: null, 1: ['08:00', '20:00'], 2: ['08:00', '20:00'], 3: ['08:00', '20:00'], 4: ['08:00', '20:00'], 5: ['08:00', '20:00'], 6: ['09:00', '17:00'] };
  // 30.11.2026 20:00 UTC: в Ташкенте уже 1 декабря, в Москве ещё 30 ноября.
  const evening = new Date('2026-11-30T20:00:00Z');
  try {
    await saveCalendar(admin, { timeZone: 'Europe/Moscow', week });
    expect(await holidaysReminderTx(SYSTEM, evening)).toBe(0);
    // Пояс Ташкент: как и прежде, напоминание приходит с 1 декабря по Ташкенту, один раз на год.
    await saveCalendar(admin, { timeZone: 'Asia/Tashkent', week });
    expect(await holidaysReminderTx(SYSTEM, evening)).toBeGreaterThan(0);
    expect(await holidaysReminderTx(SYSTEM, evening)).toBe(0);
    // Середина года: календарь даже не читается.
    expect(await holidaysReminderTx(SYSTEM, new Date('2026-06-15T12:00:00Z'))).toBe(0);
  } finally {
    await pools.root.query(`delete from hdr_business_calendars`);
  }
});
