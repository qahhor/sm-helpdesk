import 'server-only';
import { and, asc, eq, inArray, isNotNull, isNull, lt, lte, ne, notInArray, or, type SQL, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { type SystemActor, withActor } from '@/db/with-actor';
import { emitEventTx, readSetting } from '@/modules/hdc/api';
import { holidaysReminderSentTx, notifyTx } from '@/modules/hdn/api/notifications';
import { enqueueTx } from '@/modules/hdn/api/outbox';
import { staffRoster } from '@/modules/hdu/api/automation';
import { adminIds } from '@/modules/hdu/api/recipients';
import { readSlaConfig } from '@/modules/hdr/api';
import {
  AUTOCLOSE_RESOLVED_SETTING,
  AUTOCLOSE_WAITING_SETTING,
  DAY_SETTING_MAX,
  DAY_SETTING_MIN,
  DAY_SETTINGS_DEFAULT,
  NOTIFY_SOON_SETTING,
  SETTLED_STATUSES,
  SWEEP_BATCH,
  type TicketStatus,
  UPDATE_DUE_SETTING,
  WAITING_REMINDER_SETTING,
} from '../pref';
import { ticketEvents, ticketMessages, ticketPresence, tickets } from '../schema';
import { recordStatusAuditTx } from './status-change';
import { addWorkingDays, holidaysReminderYear } from '../sla';
import { systemText, type SystemTextKey } from '../system-text';
import { aiReopenedTx } from './ai';
import { lineLeadsOrAdmins } from './automation';
import { lineSettings } from './lines';
import { notifyTicketTx } from './notify';
import { markPickupBreachedTx, overduePickupsTx } from './pickup';
import { calendarFor, FIRST_RESPONSE_SLA_RUNS, needsSlaRefreshTx, refreshSla, RESOLUTION_SLA_RUNS, slaPhase, slaStarts, soonMoment } from './sla';
import { jobStepRunner, logEvent } from '@/lib/log';
import { withTicketsPeople } from './notice-identity';

// Модуль hdt, слой core: задача раз в минуту (решения 2, 8, 13, 14 плана M3; FR-TK-10, FR-TK-15, 10.5). Каждый шаг
// своей транзакцией системного актора, пачками по 200 строк с FOR UPDATE SKIP LOCKED: два экземпляра задачи не берут
// одни строки. Условия от момента now, отметки однократные: повторный запуск ничего не дублирует, отставший процесс
// догоняет всё сразу.

export type MinuteResult = {
  breached: number;
  unsnoozed: number;
  closed: number;
  refreshed: number;
  /** Сколько событий "срок скоро" записано для правил автоматизации (план M8, задача 2). */
  soon: number;
  /** Сколько передач не взяли в работу в срок (FR-LINE-06). */
  pickupOverdue: number;
  presenceRemoved: number;
  reminded: number;
  updateDue: number;
  /** Гостей, чьи обращения перешли пользователю (шаг слоя api, решение 13 вехи M4). */
  guestsMerged?: number;
  /** Шаги, которые не выполнились (план MR1, пункт Б): фоновый процесс завершает задачу ошибкой. */
  failedSteps: string[];
};

type StepRunner = ReturnType<typeof jobStepRunner>;

const SETTLED: TicketStatus[] = [...SETTLED_STATUSES];
const DAY_MS = 86_400_000;

type DaySetting = keyof typeof DAY_SETTINGS_DEFAULT;

/** Срок в рабочих днях из настроек администратора (решение 24 вехи M4). Нет значения или оно неверно: значение ТЗ. */
async function daySetting(code: DaySetting): Promise<number> {
  const value = await readSetting(code);
  return typeof value === 'number' && Number.isInteger(value) && value >= DAY_SETTING_MIN && value <= DAY_SETTING_MAX ? value : DAY_SETTINGS_DEFAULT[code];
}

/** Шаги, у которых сбоили отдельные обращения (план MR1, пункт В): итог задачи получает "<шаг>/rows". */
type RowFailures = Set<string>;

/**
 * Причина сбоя строки без параметров запроса: текст ошибки построителя содержит значения запроса, а среди них может
 * быть текст клиента (тема в уведомлении). В журнал идут первая строка ошибки базы и её код.
 */
function rowError(error: unknown): { error: string; code?: string } {
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
  const message = cause instanceof Error ? (cause.message.split('\n')[0] ?? '') : 'ошибка';
  const code = typeof (cause as { code?: unknown } | null)?.code === 'string' ? (cause as { code: string }).code : undefined;
  return { error: message.startsWith('Failed query') ? 'ошибка запроса' : message.slice(0, 200), ...(code ? { code } : {}) };
}

/**
 * Пачка шага в своей точке сохранения (разбор модуля hdt, план MR1, пункт В). Если она падает, обращения пачки
 * повторяются по одному, каждое в своей точке: сбойное пропускается с событием hdt.minute_row_failed (шаг и
 * обращение, без текста клиента), остальные записываются. Раньше одна испорченная строка откатывала всю пачку
 * и, первой по сроку, блокировала её каждую минуту.
 */
async function rowsIsolated<T extends { ticketId: string }>(
  tx: Tx,
  failures: RowFailures,
  step: string,
  rows: readonly T[],
  apply: (point: Tx, rows: readonly T[]) => Promise<number>,
): Promise<number> {
  if (rows.length === 0) return 0;
  if (rows.length > 1) {
    try {
      return await tx.transaction((point) => apply(point, rows));
    } catch {
      // Пачка не прошла: дальше по одному обращению, сбойное найдётся.
    }
  }
  let done = 0;
  for (const row of rows) {
    try {
      done += await tx.transaction((point) => apply(point, [row]));
    } catch (error) {
      logEvent('error', 'hdt.minute_row_failed', { step, ticketId: row.ticketId, ...rowError(error) });
      failures.add(step);
    }
  }
  return done;
}

/** Досчёт сроков, где пересчёт после действия клиента не прошёл (решение 2). */
async function refreshStale(actor: SystemActor, now: Date, failures: RowFailures): Promise<number> {
  return withActor(actor, async (tx) => {
    const ids = await needsSlaRefreshTx(tx, SWEEP_BATCH);
    const refreshed = await rowsIsolated(tx, failures, 'refresh', ids.map((ticketId) => ({ ticketId })), async (point, rows) => {
      for (const row of rows) await refreshSla(point, row.ticketId, now);
      return rows.length;
    });
    // Решённое кнопкой "Помогло" и открытое снова, где переход в "После AI" после действия клиента не прошёл (I3).
    const reopened = await tx
      .select({ ticketId: tickets.ticketId })
      .from(tickets)
      // Условие текстом без параметров совпадает с условием частичного индекса hdt_tickets_i27 (миграция 0097).
      .where(sql`${tickets.aiState} = 'resolved_by_ai' and ${tickets.status} not in ('resolved', 'closed')`)
      .limit(SWEEP_BATCH);
    await rowsIsolated(tx, failures, 'refresh', reopened, async (point, rows) => {
      for (const row of rows) await aiReopenedTx(point, { ticketId: row.ticketId, now });
      return rows.length;
    });
    return refreshed;
  });
}

/** Нарушение срока отмечается один раз колонкой и внутренним событием "срок нарушен" (решение 8). */
async function markBreaches(actor: SystemActor, now: Date, failures: RowFailures): Promise<number> {
  return withActor(actor, async (tx) => {
    const first = await tx
      .select({ ticketId: tickets.ticketId, orgId: tickets.orgId, queue: tickets.queue })
      .from(tickets)
      .where(
        and(
          isNull(tickets.firstRespondedOn),
          isNull(tickets.firstResponseBreachedOn),
          lt(tickets.firstResponseDueOn, now),
          // Пока отвечает помощник, нарушение не ставится: передача начнёт срок заново (план M5b, решение 15).
          ne(tickets.aiState, 'active'),
          notInArray(tickets.status, SETTLED),
          FIRST_RESPONSE_SLA_RUNS,
        ),
      )
      .orderBy(asc(tickets.firstResponseDueOn))
      .limit(SWEEP_BATCH)
      .for('update', { skipLocked: true });
    // На паузе срок решения не нарушается: при выходе из паузы он сдвинется.
    const resolution = await tx
      .select({ ticketId: tickets.ticketId, orgId: tickets.orgId, queue: tickets.queue })
      .from(tickets)
      .where(and(isNull(tickets.resolutionBreachedOn), lt(tickets.resolutionDueOn, now), isNull(tickets.slaPausedOn), notInArray(tickets.status, SETTLED), RESOLUTION_SLA_RUNS))
      .orderBy(asc(tickets.resolutionDueOn))
      .limit(SWEEP_BATCH)
      .for('update', { skipLocked: true });
    const due = [
      ...first.map((t) => ({ ...t, deadline: 'first_response' as const })),
      ...resolution.map((t) => ({ ...t, deadline: 'resolution' as const })),
    ];
    return rowsIsolated(tx, failures, 'breaches', due, async (point, rows) => {
      const firstIds = rows.filter((t) => t.deadline === 'first_response').map((t) => t.ticketId);
      const resolutionIds = rows.filter((t) => t.deadline === 'resolution').map((t) => t.ticketId);
      if (firstIds.length > 0)
        // Время нарушения это сам срок, а не время запуска задачи (M3, мелкое 1): после простоя процесса показатели
        // нарушений не сдвигаются на время простоя.
        await point.update(tickets).set({ firstResponseBreachedOn: sql`${tickets.firstResponseDueOn}` }).where(inArray(tickets.ticketId, firstIds));
      if (resolutionIds.length > 0)
        await point.update(tickets).set({ resolutionBreachedOn: sql`${tickets.resolutionDueOn}` }).where(inArray(tickets.ticketId, resolutionIds));
      await point
        .insert(ticketEvents)
        .values(rows.map((t) => ({ orgId: t.orgId, ticketId: t.ticketId, kind: 'due' as const, actorType: 'system' as const, payload: { kind: t.deadline }, isInternal: true })));
      // Событие для правил автоматизации там же, где ставится отметка нарушения (FR-AUTO-02): одно на срок.
      for (const t of rows) await emitEventTx(point, { orgId: t.orgId, ticketId: t.ticketId, kind: 'sla_breached', payload: { deadline: t.deadline } });
      // Руководителей линии (FR-SLA-06, решение 7 вехи M4) уведомляет предустановленное правило по этому событию
      // (план M8, задача 10): одно уведомление на нарушение, слой api будит разбор событий после фиксации.
      return rows.length;
    });
  });
}

/**
 * Событие "срок SLA скоро" для правил автоматизации (FR-AUTO-02; план M8, задача 2). Момент, когда срок становится
 * близким, считает пересчёт сроков (soonMoment) и хранит в колонке обращения; здесь берутся обращения, у которых он
 * наступил: по частичным индексам hdt_tickets_i23 и i24, пачками, как отметки нарушений. Колонка очищается вместе с
 * записью события, поэтому событие приходит один раз на срок и снова, когда срок сдвинулся и момент взведён заново.
 * Срок решения на паузе ("Ждём вашего ответа") не берётся: момент ждёт выхода из паузы.
 *
 * Вместе с событием исполнитель получает уведомление в портале, если администратор его не выключил (решение 0666).
 */
async function markSoon(actor: SystemActor, now: Date, failures: RowFailures): Promise<number> {
  const notify = (await readSetting(NOTIFY_SOON_SETTING)) !== false;
  return withActor(actor, async (tx) => {
    const pick = (soonOn: typeof tickets.firstResponseSoonOn, dueOn: typeof tickets.firstResponseDueOn, extra?: SQL) =>
      tx
        .select({
          ticketId: tickets.ticketId,
          orgId: tickets.orgId,
          priority: tickets.priority,
          status: tickets.status,
          createdOn: tickets.createdOn,
          firstRespondedOn: tickets.firstRespondedOn,
          dueOn,
          boundOn: tickets.boundOn,
          aiHandoffOn: tickets.aiHandoffOn,
          mode: tickets.mode,
          liveSlaOn: tickets.liveSlaOn,
          callbackSlaOn: tickets.callbackSlaOn,
        })
        .from(tickets)
        .where(and(lte(soonOn, now), extra))
        .orderBy(asc(soonOn))
        .limit(SWEEP_BATCH)
        .for('update', { skipLocked: true });
    const first = await pick(tickets.firstResponseSoonOn, tickets.firstResponseDueOn, FIRST_RESPONSE_SLA_RUNS);
    const resolution = await pick(tickets.resolutionSoonOn, tickets.resolutionDueOn, and(or(isNull(tickets.slaPausedOn), inArray(tickets.status, SETTLED)), RESOLUTION_SLA_RUNS));
    if (first.length + resolution.length === 0) return 0;
    const config = await readSlaConfig(tx);
    const due = [
      ...first.map((t) => ({ ...t, deadline: 'first_response' as const, column: 'firstResponseSoonOn' as const })),
      ...resolution.map((t) => ({ ...t, deadline: 'resolution' as const, column: 'resolutionSoonOn' as const })),
    ];
    return rowsIsolated(tx, failures, 'soon', due, async (point, rows) => {
      let emitted = 0;
      for (const t of rows) {
        const { deadline, column } = t;
        const cal = calendarFor(config, t.priority);
        // Срока уже не ждут: решено, закрыто, первый ответ дан. Момент снимается без события.
        const waiting = !SETTLED.includes(t.status) && (deadline === 'resolution' || t.firstRespondedOn === null);
        // Начало срока то же, что у пересчёта и подсветки (slaStarts; аудит 06.12.2026, С4): передача помощником,
        // привязка, живой чат или перезвон, а не создание.
        const starts = slaStarts(t);
        const start = deadline === 'resolution' ? starts.resolution : starts.firstResponse;
        const phase = waiting ? slaPhase(t.dueOn, start, now, cal) : 'calm';
        // Календарь изменили после расчёта момента, и срок ещё не близок: момент переносится на новый расчёт.
        const later = waiting && phase === 'calm' ? soonMoment(start, t.dueOn, cal) : null;
        await point.update(tickets).set({ [column]: later && later.getTime() > now.getTime() ? later : null }).where(eq(tickets.ticketId, t.ticketId));
        if (phase !== 'soon') continue;
        await emitEventTx(point, { orgId: t.orgId, ticketId: t.ticketId, kind: 'sla_soon', payload: { deadline } });
        if (notify) await notifyTicketTx(point, { ticketId: t.ticketId, kind: 'sla_soon', actorUserId: null, breach: deadline });
        emitted++;
      }
      return emitted;
    });
  });
}

/** Передач за один проход: невзятых одновременно бывает немного, список читается по частичному индексу невзятых. */
const PICKUP_BATCH = 1000;
/** Просрочка старше суток только отмечается: при первом запуске на старых данных руководитель не получает лавину. */
const PICKUP_NOTICE_MS = DAY_MS;

/**
 * Не взято в работу в срок (FR-LINE-06; план HDR2, 1.3, решение 0666): одна отметка на передачу, внутренняя запись
 * истории и уведомление руководителям принявшей линии. Срок перед клиентом она не меняет и правил не запускает.
 */
async function markPickups(actor: SystemActor, now: Date, failures: RowFailures): Promise<number> {
  const settings = await lineSettings();
  const overdue = await withActor(actor, async (tx) => overduePickupsTx(tx, { config: await readSlaConfig(tx), settings, now, limit: PICKUP_BATCH }));
  if (overdue.length === 0) return 0;
  const staff = await staffRoster();
  return withActor(actor, (tx) =>
    rowsIsolated(tx, failures, 'pickup', overdue, async (point, rows) => {
      let marked = 0;
      for (const row of rows) {
        if (!(await markPickupBreachedTx(point, row))) continue;
        marked++;
        await point.insert(ticketEvents).values({ orgId: row.orgId, ticketId: row.ticketId, kind: 'due', actorType: 'system', payload: { kind: 'pickup', line: row.line }, isInternal: true });
        if (now.getTime() - row.dueOn.getTime() <= PICKUP_NOTICE_MS)
          await notifyTicketTx(point, { ticketId: row.ticketId, kind: 'pickup_overdue', actorUserId: null, leads: lineLeadsOrAdmins(staff, row.line) });
      }
      return marked;
    }),
  );
}

/** Отложенное с прошедшим временем возвращается в очередь с событием (решение 13). */
async function returnSnoozed(actor: SystemActor, now: Date, failures: RowFailures): Promise<number> {
  return withActor(actor, async (tx) => {
    const due = await tx
      .select({ ticketId: tickets.ticketId, orgId: tickets.orgId })
      .from(tickets)
      .where(and(isNotNull(tickets.snoozedUntil), lte(tickets.snoozedUntil, now)))
      .limit(SWEEP_BATCH)
      .for('update', { skipLocked: true });
    return rowsIsolated(tx, failures, 'snoozed', due, async (point, rows) => {
      // Время возврата остаётся пометкой в очереди до первого действия сотрудника (FR-AG-13).
      // Решённому и закрытому пометка не нужна: с ним уже нечего делать, и снять её было бы некому.
      await point
        .update(tickets)
        .set({ snoozedUntil: null, snoozeReturnedOn: sql`case when ${tickets.status} in ('resolved', 'closed') then null else ${now.toISOString()}::timestamptz end` })
        .where(inArray(tickets.ticketId, rows.map((t) => t.ticketId)));
      await point.insert(ticketEvents).values(
        rows.map((t) => ({ orgId: t.orgId, ticketId: t.ticketId, kind: 'snooze' as const, actorType: 'system' as const, payload: { until: null, returned: true }, isInternal: true })),
      );
      for (const t of rows) await notifyTicketTx(point, { ticketId: t.ticketId, kind: 'snooze_returned', actorUserId: null });
      return rows.length;
    });
  });
}

/**
 * Граница предварительного отбора для "N рабочих дней": N рабочих дней бывают короче N суток (начало вечером, конец
 * в укороченную субботу), поэтому запас в сутки. Точную проверку по календарю делает отбор под блокировкой (HDT2, Б27).
 */
function earliestRipe(now: Date, days: number): Date {
  return new Date(now.getTime() - Math.max(days - 1, 0) * DAY_MS);
}

/** Закрыть системой: статус, событие, сообщение клиенту на языке обращения, журнал, сроки. */
async function closeBySystem(
  tx: Tx,
  t: { ticketId: string; orgId: string; locale: string },
  from: 'resolved' | 'waiting_customer',
  text: SystemTextKey,
  days: number,
  now: Date,
) {
  // Молчание клиента в "Ждём вашего ответа" закрывает обращение с итогом "Клиент не ответил" (HDT1, Б7; решение 0555).
  await tx.update(tickets).set({ status: 'closed', closedOn: sql`now()`, ...(from === 'waiting_customer' ? { resolutionType: 'no_response' as const } : {}) }).where(eq(tickets.ticketId, t.ticketId));
  await recordStatusAuditTx(tx, t, { from, to: 'closed', by: { type: 'system' }, auditDetails: { auto: true } });
  await tx.insert(ticketMessages).values({ orgId: t.orgId, ticketId: t.ticketId, authorType: 'system', body: systemText(t.locale, text, { days }) });
  await refreshSla(tx, t.ticketId, now);
  await notifyTicketTx(tx, { ticketId: t.ticketId, kind: 'auto_closed', actorUserId: null });
}

/**
 * Автозакрытие: "Решено" без реакции 5 рабочих дней (FR-TK-10), "Ждём вашего ответа" 7 рабочих дней (FR-TK-15), сроки из
 * настроек администратора (решение 24 вехи M4),
 * только если после начала отсчёта клиент не писал. Отбор по календарным дням (рабочих не меньше), затем по
 * рабочему календарю поддержки.
 */
async function autoClose(actor: SystemActor, now: Date, failures: RowFailures): Promise<number> {
  const resolvedDays = await daySetting(AUTOCLOSE_RESOLVED_SETTING);
  const waitingDays = await daySetting(AUTOCLOSE_WAITING_SETTING);
  const resolvedDue = and(eq(tickets.status, 'resolved'), lte(tickets.resolvedOn, earliestRipe(now, resolvedDays)));
  const waitingDue = and(
    eq(tickets.status, 'waiting_customer'),
    lte(tickets.waitingCustomerSince, earliestRipe(now, waitingDays)),
    or(isNull(tickets.lastClientMessageOn), lte(tickets.lastClientMessageOn, tickets.waitingCustomerSince)),
  );
  // Кандидаты читаются без блокировки, чтобы получатели писем о закрытии были прочитаны до транзакции (проверка
  // качества, Q2). Блокирует и перепроверяет строки сама транзакция.
  const candidates = await withActor(actor, async (tx) => [
    ...(await tx.select({ ticketId: tickets.ticketId }).from(tickets).where(resolvedDue).orderBy(asc(tickets.resolvedOn)).limit(SWEEP_BATCH)),
    ...(await tx.select({ ticketId: tickets.ticketId }).from(tickets).where(waitingDue).orderBy(asc(tickets.waitingCustomerSince)).limit(SWEEP_BATCH)),
  ]);
  if (candidates.length === 0) return 0;
  return withTicketsPeople(actor, candidates.map((t) => t.ticketId), () => withActor(actor, async (tx) => {
    const calendar = (await readSlaConfig(tx)).calendar;
    const resolved = await tx
      .select({ ticketId: tickets.ticketId, orgId: tickets.orgId, locale: tickets.locale, since: tickets.resolvedOn })
      .from(tickets)
      .where(resolvedDue)
      .orderBy(asc(tickets.resolvedOn))
      .limit(SWEEP_BATCH)
      .for('update', { skipLocked: true });
    const waiting = await tx
      .select({ ticketId: tickets.ticketId, orgId: tickets.orgId, locale: tickets.locale, since: tickets.waitingCustomerSince })
      .from(tickets)
      .where(waitingDue)
      .orderBy(asc(tickets.waitingCustomerSince))
      .limit(SWEEP_BATCH)
      .for('update', { skipLocked: true });
    const ripe = (since: Date | null, days: number) => since !== null && addWorkingDays(since, days, calendar).getTime() <= now.getTime();
    const due = [
      ...resolved.filter((t) => ripe(t.since, resolvedDays)).map((t) => ({ ...t, from: 'resolved' as const, text: 'autoCloseResolved' as const, days: resolvedDays })),
      ...waiting.filter((t) => ripe(t.since, waitingDays)).map((t) => ({ ...t, from: 'waiting_customer' as const, text: 'autoCloseWaiting' as const, days: waitingDays })),
    ];
    return rowsIsolated(tx, failures, 'auto-close', due, async (point, rows) => {
      for (const t of rows) await closeBySystem(point, t, t.from, t.text, t.days, now);
      return rows.length;
    });
  }));
}

/**
 * Напоминание клиенту (FR-TK-15): "Ждём вашего ответа" N рабочих дней без сообщения клиента. Одно напоминание
 * за период ожидания: отметка waiting_reminded_on позже начала паузы. Если пора уже закрывать, напоминания нет.
 */
async function remindWaiting(actor: SystemActor, now: Date, failures: RowFailures): Promise<number> {
  const reminderDays = await daySetting(WAITING_REMINDER_SETTING);
  const waitingDays = await daySetting(AUTOCLOSE_WAITING_SETTING);
  if (reminderDays >= waitingDays) return 0;
  const remindDue = and(
    eq(tickets.status, 'waiting_customer'),
    lte(tickets.waitingCustomerSince, earliestRipe(now, reminderDays)),
    or(isNull(tickets.waitingRemindedOn), lt(tickets.waitingRemindedOn, tickets.waitingCustomerSince)),
    or(isNull(tickets.lastClientMessageOn), lte(tickets.lastClientMessageOn, tickets.waitingCustomerSince)),
  );
  // Кандидаты без блокировки: получатели напоминания читаются до транзакции (проверка качества, Q2).
  const candidates = await withActor(actor, (tx) => tx.select({ ticketId: tickets.ticketId }).from(tickets).where(remindDue).orderBy(asc(tickets.waitingCustomerSince)).limit(SWEEP_BATCH));
  if (candidates.length === 0) return 0;
  return withTicketsPeople(actor, candidates.map((t) => t.ticketId), () => withActor(actor, async (tx) => {
    const calendar = (await readSlaConfig(tx)).calendar;
    const due = await tx
      .select({ ticketId: tickets.ticketId, since: tickets.waitingCustomerSince })
      .from(tickets)
      .where(remindDue)
      .orderBy(asc(tickets.waitingCustomerSince))
      .limit(SWEEP_BATCH)
      .for('update', { skipLocked: true });
    const ready = due.filter(
      (t) =>
        t.since !== null &&
        addWorkingDays(t.since, reminderDays, calendar).getTime() <= now.getTime() &&
        addWorkingDays(t.since, waitingDays, calendar).getTime() > now.getTime(),
    );
    return rowsIsolated(tx, failures, 'reminder', ready, async (point, rows) => {
      for (const t of rows) {
        await point.update(tickets).set({ waitingRemindedOn: now }).where(eq(tickets.ticketId, t.ticketId));
        await notifyTicketTx(point, { ticketId: t.ticketId, kind: 'waiting_reminder', actorUserId: null, closeInDays: waitingDays - reminderDays });
      }
      return rows.length;
    });
  }));
}

/**
 * Регулярное обновление (FR-SLA-09): клиент получает сообщение сотрудника по обращению "В разработке" не реже
 * раза в N рабочих дней (настройка, по умолчанию 5). За рабочий день до срока исполнитель получает напоминание,
 * одно за период. Начало периода: последний публичный ответ сотрудника или переход в "В разработке".
 */
async function remindUpdates(actor: SystemActor, now: Date, failures: RowFailures): Promise<number> {
  const days = await daySetting(UPDATE_DUE_SETTING);
  const candidates = await withActor(actor, async (tx) => {
    const calendar = (await readSlaConfig(tx)).calendar;
    // Отбор в базе: только обращения, у которых напоминания за этот период ещё не было и которые по календарным дням
    // уже могут быть близки к сроку. Иначе первые 200 строк проверялись бы каждую минуту, а остальные не доходили бы
    // до проверки (итоговая проверка M4, замечание I9). Граница на сутки мягче числа рабочих дней: срок вне графика
    // своего дня сдвигается к концу рабочего дня, и N рабочих дней бывают короче N суток (вторник 19:30 плюс 4 дня
    // это суббота 17:00). Точную проверку делает addWorkingDays ниже.
    const earliest = new Date(now.getTime() - Math.max(days - 2, 0) * DAY_MS);
    const result = await tx.execute<{ ticket_id: string; since: Date | string; reminded: Date | string | null }>(sql`
      select c.ticket_id, c.reminded, c.since
        from (select t.ticket_id, t.update_reminded_on as reminded, greatest(
                coalesce((select max(m.created_on) from hdt_ticket_messages m
                           where m.ticket_id = t.ticket_id and m.author_type = 'staff' and not m.is_internal), t.created_on),
                coalesce((select max(e.created_on) from hdt_ticket_events e
                           where e.ticket_id = t.ticket_id and e.kind = 'status' and e.payload ->> 'to' = 'in_development'), t.created_on)
              ) as since
                from hdt_tickets t
               where t.status = 'in_development' and t.assignee_id is not null) c
       where c.since <= ${earliest.toISOString()}::timestamptz
         and (c.reminded is null or c.reminded < c.since)
       order by c.since
       limit ${SWEEP_BATCH}`);
    const due: { ticketId: string; since: string }[] = [];
    for (const row of result.rows) {
      const since = new Date(row.since);
      if (row.reminded && new Date(row.reminded).getTime() >= since.getTime()) continue;
      if (addWorkingDays(since, Math.max(days - 1, 0), calendar).getTime() > now.getTime()) continue;
      due.push({ ticketId: row.ticket_id, since: since.toISOString() });
    }
    return due;
  });
  if (candidates.length === 0) return 0;
  // Получатели всей пачки читаются до транзакции двумя запросами (HDT1, М5), строки блокируются одним запросом:
  // два параллельных запуска не напомнят дважды, а пачка не платит по транзакции и блокировке за строку.
  return withTicketsPeople(actor, candidates.map((c) => c.ticketId), () => withActor(actor, async (tx) => {
    const locked = await tx.execute<{ ticket_id: string }>(sql`
      select t.ticket_id
        from hdt_tickets t
        join jsonb_to_recordset(${JSON.stringify(candidates.map((c) => ({ ticket_id: c.ticketId, since: c.since })))}::jsonb) as c(ticket_id uuid, since timestamptz) on c.ticket_id = t.ticket_id
       where t.status = 'in_development' and (t.update_reminded_on is null or t.update_reminded_on < c.since)
       order by t.ticket_id
         for update of t skip locked`);
    const ready = locked.rows.map((row) => ({ ticketId: row.ticket_id }));
    return rowsIsolated(tx, failures, 'update-due', ready, async (point, rows) => {
      for (const t of rows) {
        await point.update(tickets).set({ updateRemindedOn: now }).where(eq(tickets.ticketId, t.ticketId));
        await notifyTicketTx(point, { ticketId: t.ticketId, kind: 'update_due', actorUserId: null });
      }
      return rows.length;
    });
  }));
}

/** Крайние пояса: декабрь хоть где-то на Земле наступает раньше всего в первом и кончается позже всего во втором. */
const EARLIEST_ZONE = 'Pacific/Kiritimati';
const LATEST_ZONE = 'Etc/GMT+12';

/**
 * Праздники следующего года (FR-SLA-12): с 1 декабря по поясу календаря поддержки (аудит 06.12.2026, С8; план UX7,
 * ответ владельца А), если список следующего года пуст, администраторам уведомление и письмо. Одно напоминание на
 * год: уже отправленное видно по уведомлению с этим годом. Задача идёт по расписанию сервера, как и прежде.
 */
export async function holidaysReminderTx(actor: SystemActor, now: Date): Promise<number> {
  // Вне декабря во всех поясах календарь не читается: лишней транзакции раз в минуту одиннадцать месяцев нет.
  if (holidaysReminderYear(now, EARLIEST_ZONE) === null && holidaysReminderYear(now, LATEST_ZONE) === null) return 0;
  const admins = await adminIds();
  if (admins.length === 0) return 0;
  return withActor(actor, async (tx) => {
    const calendar = (await readSlaConfig(tx)).calendar;
    const next = holidaysReminderYear(now, calendar.timeZone);
    if (next === null) return 0;
    if (calendar.holidays.some((day) => day.startsWith(`${next}-`))) return 0;
    if (await holidaysReminderSentTx(tx, next)) return 0;
    for (const userId of admins) {
      await notifyTx(tx, { userId, kind: 'holidays_reminder', payload: { year: next } });
      await enqueueTx(tx, {
        channel: 'email',
        recipient: { kind: 'user', userId },
        template: 'holidays_reminder',
        payload: { template: 'holidays_reminder', year: next, url: '/agent/settings/sla?tab=calendar' },
        locale: 'ru',
      });
    }
    return admins.length;
  });
}

/** Отметки присутствия с истёкшим сроком (10.5: строки старше минуты удаляет фоновая задача). */
async function removePresence(actor: SystemActor, now: Date): Promise<number> {
  return withActor(actor, async (tx) => {
    const removed = await tx.delete(ticketPresence).where(lt(ticketPresence.expiresOn, now)).returning({ ticketId: ticketPresence.ticketId });
    return removed.length;
  });
}

/** Шаг задачи раз в минуту дольше этого порога пишется в журнал. */
const SLOW_STEP_MS = 5000;

/**
 * Шаг своей транзакцией: сбой одного шага (испорченный календарь, взаимная блокировка) не останавливает остальные,
 * следующая минута повторит его (итоговая проверка M3). Сбой пишется событием job.step_failed и попадает в итог
 * задачи (failedSteps): фоновый процесс завершает её ошибкой, и дежурные получают сигнал (план MR1, пункт Б).
 */
function timedStep(runner: StepRunner, name: string, run: () => Promise<number>): Promise<number> {
  return runner.step(
    name,
    async () => {
      const startedAt = performance.now();
      const result = await run();
      // Длительность шага: по ней видно, какой шаг замедляется с ростом базы (аудит 23.11.2026, P3 и O1).
      const ms = Math.round(performance.now() - startedAt);
      if (ms >= SLOW_STEP_MS) logEvent('warn', 'tickets.minute.slow_step', { step: name, ms });
      return result;
    },
    0,
  );
}

export async function ticketsMinuteTx(actor: SystemActor, now: Date): Promise<MinuteResult> {
  const runner = jobStepRunner('tickets.minute');
  const step = (name: string, run: () => Promise<number>) => timedStep(runner, name, run);
  const rows: RowFailures = new Set();
  const refreshed = await step('refresh', () => refreshStale(actor, now, rows));
  // Сначала "срок скоро", затем нарушения: после простоя процесса по уже нарушенному сроку придёт только нарушение.
  const soon = await step('soon', () => markSoon(actor, now, rows));
  const breached = await step('breaches', () => markBreaches(actor, now, rows));
  const pickupOverdue = await step('pickup', () => markPickups(actor, now, rows));
  const unsnoozed = await step('snoozed', () => returnSnoozed(actor, now, rows));
  const reminded = await step('reminder', () => remindWaiting(actor, now, rows));
  const updateDue = await step('update-due', () => remindUpdates(actor, now, rows));
  await step('holidays', () => holidaysReminderTx(actor, now));
  const closed = await step('auto-close', () => autoClose(actor, now, rows));
  const presenceRemoved = await step('presence', () => removePresence(actor, now));
  // Сбойные обращения шагов (пункт В) тоже завершают задачу ошибкой: дежурные видят, что обращение застряло.
  for (const name of rows) runner.failed.push(`${name}/rows`);
  return { breached, unsnoozed, closed, refreshed, soon, pickupOverdue, presenceRemoved, reminded, updateDue, failedSteps: runner.failed };
}
