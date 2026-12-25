import 'server-only';
import { and, asc, desc, eq, gte, isNotNull, isNull, lt, lte, ne, notInArray, or, type SQL, sql } from 'drizzle-orm';
import type { PgUpdateSetSource } from 'drizzle-orm/pg-core';
import type { Tx } from '@/db/client';
import type { ClientCategory, SlaConfig } from '@/modules/hdr/api';
import { readSlaConfig, slaPolicyFor } from '@/modules/hdr/api';
import { orgFactsTx } from '@/modules/hdu/api/automation';
import { SERVICE_ORG_ID } from '@/modules/hdu/api/guests';
import {
  CALLBACK_SLA_DEFAULT_MIN,
  CALLBACK_SLA_SETTING,
  LIVE_SLA_DEFAULT_MIN,
  LIVE_SLA_SETTING,
  type Priority,
  SALES_SLA_DEFAULT_MIN,
  SALES_SLA_SETTING,
  SETTLED_STATUSES,
  type TicketStatus,
} from '../pref';
import { readTimingSettingTx } from '@/modules/hdc/api';
import { addWorkingMinutes, type Calendar, policyDue, workingMinutesBetween } from '../sla';
import { type SlaTerms, ticketEvents, tickets } from '../schema';

// Модуль hdt, слой core: сроки обращения (ТЗ: 7.4, FR-SLA-03, FR-SLA-05, 11.7; решения 1, 2, 7 плана M3, решение 0032).
// Одна функция пересчитывает оба срока по событиям обращения: создание, смена приоритета, вход и выход из
// "Ждём вашего ответа", первый ответ. Моменты паузы берутся из истории статусов, поэтому досчёт задачей позже
// события не искажает паузу. Решённое и закрытое срок решения не двигают.

export type SlaState = { firstResponseDueOn: Date | null; resolutionDueOn: Date | null; pausedSince: Date | null };

/** Срок первого ответа живого чата в рабочих минутах: настройка, иначе 3 (ТЗ 19.18, решение 85; план C3, решение 7). */
export async function liveSlaMinutes(tx: Tx): Promise<number> {
  // В транзакции вызывающего: без вложенной транзакции под блокировкой строки обращения (проверка C3, находка 6). Срок
  // из закрытого списка виден и сотруднику (миграция 0542): пересчёт идёт и в транзакции его действия.
  const value = await readTimingSettingTx(tx, LIVE_SLA_SETTING);
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 120 ? value : LIVE_SLA_DEFAULT_MIN;
}

/** Срок перезвона по пропущенному звонку в рабочих минутах: настройка, иначе 30 (ТЗ 19.18, решение 85; веха C6). */
async function callbackSlaMinutes(tx: Tx): Promise<number> {
  const value = await readTimingSettingTx(tx, CALLBACK_SLA_SETTING);
  return typeof value === 'number' && Number.isInteger(value) && value >= 5 && value <= 480 ? value : CALLBACK_SLA_DEFAULT_MIN;
}

/** Срок первого ответа линии продаж в рабочих минутах: настройка, иначе 15 (EXT1-5, решение 0348, ответ владельца 2). */
export async function salesSlaMinutes(tx: Tx): Promise<number> {
  return salesMinutesOf(await readTimingSettingTx(tx, SALES_SLA_SETTING));
}

/** Срок первого ответа продаж по значению настройки: рабочих минут от 1 до 480, иначе по умолчанию. */
export function salesMinutesOf(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 480 ? value : SALES_SLA_DEFAULT_MIN;
}

export const clockCalendar = (clock: 'business' | '24x7', calendar: SlaConfig['calendar']): Calendar => (clock === '24x7' ? '24x7' : calendar);
export const calendarFor = (config: SlaConfig, priority: Priority): Calendar => clockCalendar(config.policies[priority].clock, config.calendar);

/**
 * Сроки от момента создания с учётом рабочих минут паузы. category: категория организации-клиента, её срок заменяет
 * общий срок приоритета (план SQ1, решение 0424); режим отсчёта и календарь общие.
 */
export function dueDates(
  createdOn: Date,
  priority: Priority,
  pausedMinutes: number,
  config: SlaConfig,
  category: ClientCategory | null = null,
): { firstResponseDueOn: Date; resolutionDueOn: Date } {
  const cal = calendarFor(config, priority);
  // Одна формула с предпросмотром на экране сроков (policyDue, решение 0316).
  const due = policyDue(createdOn, slaPolicyFor(config, priority, category), config.calendar);
  return {
    firstResponseDueOn: due.firstResponse,
    resolutionDueOn: pausedMinutes > 0 ? addWorkingMinutes(due.resolution, pausedMinutes, cal) : due.resolution,
  };
}

/**
 * Статусы, в которых срок решения стоит: ход клиента. "Ждём вашего ответа" (FR-SLA-05), а также "Решено" и
 * "Закрыто": открытое снова обращение продолжает срок с того места, где его решили (итоговая проверка M3).
 */
export const PAUSED_STATUSES: readonly TicketStatus[] = ['waiting_customer', 'resolved', 'closed'];
const PAUSED_SQL = sql`(${sql.join(PAUSED_STATUSES.map((status) => sql`${status}`), sql`, `)})`;

/** Момент события статуса: последний вход в паузу не позже now или первый выход из паузы не раньше since. */
async function statusMoment(tx: Tx, ticketId: string, opts: { enter: true; notAfter: Date } | { enter: false; since: Date }): Promise<Date | null> {
  const where = opts.enter
    ? and(eq(ticketEvents.ticketId, ticketId), eq(ticketEvents.kind, 'status'), sql`${ticketEvents.payload}->>'to' in ${PAUSED_SQL}`, lte(ticketEvents.createdOn, opts.notAfter))
    : and(
        eq(ticketEvents.ticketId, ticketId),
        eq(ticketEvents.kind, 'status'),
        sql`${ticketEvents.payload}->>'from' in ${PAUSED_SQL}`,
        sql`${ticketEvents.payload}->>'to' not in ${PAUSED_SQL}`,
        gte(ticketEvents.createdOn, opts.since),
      );
  const [row] = await tx
    .select({ at: ticketEvents.createdOn })
    .from(ticketEvents)
    .where(where)
    .orderBy(opts.enter ? desc(ticketEvents.createdOn) : asc(ticketEvents.createdOn))
    .limit(1);
  return row?.at ?? null;
}

/** Поля обращения, от которых отсчитываются сроки. */
export type SlaStartFields = {
  createdOn: Date;
  boundOn: Date | null;
  aiHandoffOn: Date | null;
  mode: string;
  liveSlaOn: Date | null;
  callbackSlaOn: Date | null;
};

/** Начала сроков обращения: от них считаются сами сроки и момент "скоро" (событие правил и подсветка). */
export type SlaStarts = {
  /** Создание или привязка из "Неопознанных": от неё срок решения. */
  base: Date;
  /** Передача помощником позже привязки или null. */
  handoffOn: Date | null;
  /** Живой чат у сотрудника или null. */
  liveSla: Date | null;
  /** Пропущенный звонок или null. */
  callbackOn: Date | null;
  /** Начало срока первого ответа: живой чат, перезвон, передача помощником или base. */
  firstResponse: Date;
  /** Начало срока решения: base. */
  resolution: Date;
};

/**
 * Какие сроки идут у обращения в "Неопознанных" (ТЗ 19.18, решение 85; HDT2, Б14): срок перед клиентом начинается
 * после привязки. До неё нарушаются только срок живого чата и срок перезвона по пропущенному звонку, а срок первого
 * ответа по приоритету и срок решения не нарушаются и не дают событий "скоро" и "нарушен".
 */
export const FIRST_RESPONSE_SLA_RUNS: SQL = or(ne(tickets.orgId, SERVICE_ORG_ID), isNotNull(tickets.callbackSlaOn), and(eq(tickets.mode, 'live'), isNotNull(tickets.liveSlaOn)))!;
export const RESOLUTION_SLA_RUNS: SQL = ne(tickets.orgId, SERVICE_ORG_ID);

/**
 * Срок прошёл, нарушения ещё не отмечено (решение 0673). Одно условие на минутную задачу, которая ставит отметку, и на
 * показатели, которые её не ждут. Первый ответ: пока отвечает помощник, нарушения нет, передача начнёт срок заново
 * (план M5b, решение 15). Решение: на паузе срок не нарушается, при выходе из паузы он сдвинется.
 */
export const firstResponseOverdue = (now: Date): SQL =>
  and(isNull(tickets.firstRespondedOn), isNull(tickets.firstResponseBreachedOn), lt(tickets.firstResponseDueOn, now), ne(tickets.aiState, 'active'), notInArray(tickets.status, [...SETTLED_STATUSES]), FIRST_RESPONSE_SLA_RUNS)!;
export const resolutionOverdue = (now: Date): SQL =>
  and(isNull(tickets.resolutionBreachedOn), lt(tickets.resolutionDueOn, now), isNull(tickets.slaPausedOn), notInArray(tickets.status, [...SETTLED_STATUSES]), RESOLUTION_SLA_RUNS)!;

/**
 * Время нарушения: отметка или, пока её нет, сам прошедший срок. Задача пишет в отметку тот же срок, поэтому значение
 * до и после её запуска одно. Пусто, если нарушения нет.
 */
export const firstResponseBreach = (now: Date) =>
  sql<Date | null>`coalesce(${tickets.firstResponseBreachedOn}, case when ${firstResponseOverdue(now)} then ${tickets.firstResponseDueOn} end)`.mapWith(tickets.firstResponseBreachedOn);
export const resolutionBreach = (now: Date) =>
  sql<Date | null>`coalesce(${tickets.resolutionBreachedOn}, case when ${resolutionOverdue(now)} then ${tickets.resolutionDueOn} end)`.mapWith(tickets.resolutionBreachedOn);

/**
 * Начала сроков одной формулой для пересчёта, очереди и страницы обращения (аудит 06.12.2026, С4; решение 0320): подсветка
 * "скоро" считается от того же начала, что событие правил sla_soon, а не от создания.
 */
export function slaStarts(t: SlaStartFields): SlaStarts {
  // Обращение из "Неопознанных" привязано к организации (веха C4, ТЗ 19.18, решение 85): сроки перед клиентом
  // считаются от привязки, а не от создания.
  const base = t.boundOn ?? t.createdOn;
  // Помощник передал обращение (FR-SLA-10, план M5b, решение 15): срок первого ответа сотрудника считается заново
  // от момента передачи. Срок решения по-прежнему от создания (или привязки).
  const handoffOn = t.aiHandoffOn && (!t.boundOn || t.aiHandoffOn > t.boundOn) ? t.aiHandoffOn : null;
  // Живой чат назначен сотруднику в рабочее время (C3, ТЗ 19.18, решение 85): первый ответ за 3 рабочие минуты
  // (настройка), пока обращение живое. Переход в обычный режим снимает отметку: срок снова по приоритету.
  const liveSla = t.mode === 'live' && t.liveSlaOn instanceof Date ? t.liveSlaOn : null;
  // Пропущенный звонок (веха C6, CH-48, ТЗ 19.18): первый ответ - перезвон за 30 рабочих минут от звонка; в нерабочее
  // время от начала рабочего дня (рабочие минуты так и считаются).
  const callbackOn = t.callbackSlaOn instanceof Date ? t.callbackSlaOn : null;
  return { base, handoffOn, liveSla, callbackOn, firstResponse: liveSla ?? callbackOn ?? handoffOn ?? base, resolution: base };
}

/** Начало срока, который сейчас показывается: первого ответа, пока его не было, иначе решения. */
export function shownSlaStart(t: SlaStartFields & { firstRespondedOn: Date | null }): Date {
  const starts = slaStarts(t);
  return t.firstRespondedOn ? starts.resolution : starts.firstResponse;
}

/** Даты сроков по обещанным минутам и дням: одна формула для расчёта по событию и пересчёта после правки графика. */
export function dueByTerms(starts: Pick<SlaStarts, 'firstResponse' | 'resolution'>, terms: SlaTerms, pausedMinutes: number, calendar: SlaConfig['calendar']): { firstResponseDueOn: Date; resolutionDueOn: Date } {
  const policy = { firstResponseMinutes: terms.first, resolutionMinutes: terms.resolutionMinutes, resolutionDays: terms.resolutionDays, clock: terms.clock };
  const { resolution } = policyDue(starts.resolution, policy, calendar);
  return {
    firstResponseDueOn: addWorkingMinutes(starts.firstResponse, terms.first, clockCalendar(terms.firstClock, calendar)),
    resolutionDueOn: pausedMinutes > 0 ? addWorkingMinutes(resolution, pausedMinutes, clockCalendar(terms.clock, calendar)) : resolution,
  };
}

const sameTerms = (a: SlaTerms | null, b: SlaTerms | null): boolean =>
  a === b ||
  (a !== null && b !== null && a.first === b.first && a.firstClock === b.firstClock && a.resolutionMinutes === b.resolutionMinutes && a.resolutionDays === b.resolutionDays && a.clock === b.clock);

/** Поля строки обращения, которые действие меняет вместе с пересчётом сроков. */
export type TicketPatch = PgUpdateSetSource<typeof tickets>;

/**
 * Пересчёт сроков в транзакции актора, который меняет обращение. Нет обращения или оно не видно актору: null.
 *
 * set: поля, которые действие меняет тем же обновлением (статус, приоритет, исполнитель). Сроки считаются уже
 * по новым статусу и приоритету, и строка обращения пишется один раз вместо двух (аудит 23.11.2026, находка P8).
 * Событие смены статуса действие пишет до вызова: по его времени ставится начало паузы.
 * Без set и без изменения сроков обновления нет вовсе.
 */
export async function refreshSla(tx: Tx, ticketId: string, now: Date, set: TicketPatch = {}): Promise<SlaState | null> {
  const [t] = await tx
    .select({
      orgId: tickets.orgId,
      createdOn: tickets.createdOn,
      priority: tickets.priority,
      status: tickets.status,
      pausedOn: tickets.slaPausedOn,
      pausedMinutes: tickets.slaPausedMinutes,
      firstResponseDueOn: tickets.firstResponseDueOn,
      resolutionDueOn: tickets.resolutionDueOn,
      firstRespondedOn: tickets.firstRespondedOn,
      firstResponseSoonOn: tickets.firstResponseSoonOn,
      resolutionSoonOn: tickets.resolutionSoonOn,
      aiHandoffOn: tickets.aiHandoffOn,
      mode: tickets.mode,
      liveSlaOn: tickets.liveSlaOn,
      boundOn: tickets.boundOn,
      callbackSlaOn: tickets.callbackSlaOn,
      queue: tickets.queue,
      terms: tickets.slaTerms,
    })
    .from(tickets)
    .where(eq(tickets.ticketId, ticketId))
    .for('update');
  if (!t) return null;
  const status = typeof set.status === 'string' ? (set.status as typeof t.status) : t.status;
  const priority = typeof set.priority === 'string' ? (set.priority as typeof t.priority) : t.priority;
  const config = await readSlaConfig(tx);
  const cal = calendarFor(config, priority);
  let pausedOn = t.pausedOn;
  let pausedMinutes = t.pausedMinutes;
  // Приоритет сменили на паузе (аудит 06.12.2026, С4; решение 0320): минуты паузы до смены считаются по календарю
  // прежнего приоритета в момент смены, дальше пауза идёт от этого момента по календарю нового. Иначе при смене
  // "круглосуточно" на "рабочее время" накопленные минуты переходили бы в другую шкалу при выходе из паузы.
  if (pausedOn && priority !== t.priority && pausedOn.getTime() < now.getTime()) {
    pausedMinutes += workingMinutesBetween(pausedOn, now, calendarFor(config, t.priority));
    pausedOn = now;
  }
  const paused = PAUSED_STATUSES.includes(status);
  if (paused && !pausedOn) {
    pausedOn = (await statusMoment(tx, ticketId, { enter: true, notAfter: now })) ?? now;
  } else if (!paused && pausedOn) {
    const resumed = (await statusMoment(tx, ticketId, { enter: false, since: pausedOn })) ?? now;
    pausedMinutes += workingMinutesBetween(pausedOn, resumed, cal);
    pausedOn = null;
  }
  const settled = status === 'resolved' || status === 'closed';
  const starts = slaStarts({
    createdOn: t.createdOn,
    boundOn: set.boundOn instanceof Date ? set.boundOn : t.boundOn,
    aiHandoffOn: set.aiHandoffOn instanceof Date ? set.aiHandoffOn : t.aiHandoffOn,
    mode: typeof set.mode === 'string' ? set.mode : t.mode,
    liveSlaOn: set.liveSlaOn !== undefined ? (set.liveSlaOn as Date | null) : t.liveSlaOn,
    callbackSlaOn: set.callbackSlaOn !== undefined ? (set.callbackSlaOn as Date | null) : t.callbackSlaOn,
  });
  const { liveSla, callbackOn } = starts;
  // Категория организации на момент пересчёта (решение 0424): смена категории, как и смена сроков в настройках,
  // действует на новые расчёты (FR-SLA-01). Справочник категорий без строки категории ничего не меняет.
  const category = config.categories && Object.keys(config.categories).length > 0 ? ((await orgFactsTx(tx, [t.orgId])).get(t.orgId)?.category ?? null) : null;
  const policy = slaPolicyFor(config, priority, category);
  const terms: SlaTerms = { first: policy.firstResponseMinutes, firstClock: policy.clock, resolutionMinutes: policy.resolutionMinutes, resolutionDays: policy.resolutionDays, clock: policy.clock };
  if (liveSla) terms.first = await liveSlaMinutes(tx);
  if (callbackOn && !liveSla) Object.assign(terms, { first: await callbackSlaMinutes(tx), firstClock: 'business' });
  // Линия продаж: свой срок первого ответа в рабочее время (EXT1-5). Живой чат и перезвон держат свои сроки.
  const queue = typeof set.queue === 'string' ? set.queue : t.queue;
  if (queue === 'sales' && !liveSla && !callbackOn) Object.assign(terms, { first: await salesSlaMinutes(tx), firstClock: 'business' });
  const due = dueByTerms(starts, terms, pausedMinutes, config.calendar);
  // У решённого и закрытого остаются прежние сроки и то, по чему они посчитаны.
  const keepTerms = settled && t.firstResponseDueOn !== null && t.resolutionDueOn !== null;
  const nextTerms = keepTerms ? t.terms : terms;
  const next = {
    firstResponseDueOn: settled && t.firstResponseDueOn ? t.firstResponseDueOn : due.firstResponseDueOn,
    resolutionDueOn: settled && t.resolutionDueOn ? t.resolutionDueOn : due.resolutionDueOn,
  };
  const same = (a: Date | null, b: Date | null) => (a?.getTime() ?? null) === (b?.getTime() ?? null);
  const slaChanged =
    !same(next.firstResponseDueOn, t.firstResponseDueOn) || !same(next.resolutionDueOn, t.resolutionDueOn) || !same(pausedOn, t.pausedOn) || pausedMinutes !== t.pausedMinutes || !sameTerms(nextTerms, t.terms);
  // Момент "срок скоро" (событие sla_soon, FR-AUTO-02) взводится заново, когда срок сдвинулся, и снимается у
  // решённого, закрытого и после первого ответа. Срок не менялся: момент остаётся как есть (уже записанное событие
  // повторно не придёт). Пауза момент не трогает: на паузе задача его не берёт, а выход из паузы сдвигает срок.
  const responded = set.firstRespondedOn !== undefined ? set.firstRespondedOn !== null : t.firstRespondedOn !== null;
  const soon = {
    firstResponseSoonOn:
      settled || responded ? null : same(next.firstResponseDueOn, t.firstResponseDueOn) ? t.firstResponseSoonOn : soonMoment(starts.firstResponse, next.firstResponseDueOn, cal),
    resolutionSoonOn: settled ? null : same(next.resolutionDueOn, t.resolutionDueOn) ? t.resolutionSoonOn : soonMoment(starts.resolution, next.resolutionDueOn, cal),
  };
  const soonChanged = !same(soon.firstResponseSoonOn, t.firstResponseSoonOn) || !same(soon.resolutionSoonOn, t.resolutionSoonOn);
  // Сроки не изменились и действию нечего писать: строка не переписывается.
  if (slaChanged || soonChanged || Object.keys(set).length > 0)
    await tx
      .update(tickets)
      .set({ ...set, ...(slaChanged ? { ...next, slaPausedOn: pausedOn, slaPausedMinutes: pausedMinutes, slaTerms: nextTerms } : {}), ...(soonChanged ? soon : {}) })
      .where(eq(tickets.ticketId, ticketId));
  return { ...next, pausedSince: pausedOn };
}

/**
 * Обращения, где пересчёт после действия клиента не прошёл: нет сроков или пауза не совпадает со статусом.
 *
 * Три запроса вместо одного с "или" (аудит 23.11.2026, находка P3): каждый идёт по своему частичному индексу и не
 * просматривает закрытые обращения. Условия записаны текстом без параметров и совпадают с условиями индексов
 * hdt_tickets_i12 и hdt_tickets_i17: по ним планировщик выбирает индекс. Список статусов с паузой сверяет тест.
 */
export async function needsSlaRefreshTx(tx: Tx, limit: number): Promise<string[]> {
  const pick = (where: SQL) => tx.select({ ticketId: tickets.ticketId, createdOn: tickets.createdOn }).from(tickets).where(where).orderBy(asc(tickets.createdOn)).limit(limit);
  const open = sql`${tickets.status} not in ('resolved', 'closed')`;
  const noDueDates = await pick(and(open, or(isNull(tickets.firstResponseDueOn), isNull(tickets.resolutionDueOn))) as SQL);
  const pausedButActive = await pick(and(open, sql`${tickets.status} <> 'waiting_customer'`, isNotNull(tickets.slaPausedOn)) as SQL);
  const notPausedButShould = await pick(sql`${tickets.slaPausedOn} is null and ${tickets.status} in ('waiting_customer', 'resolved', 'closed')`);
  const rows = [...noDueDates, ...pausedButActive, ...notPausedButShould].sort((x, y) => x.createdOn.getTime() - y.createdOn.getTime());
  return [...new Set(rows.map((row) => row.ticketId))].slice(0, limit);
}

export type SlaPhase = 'calm' | 'soon' | 'breached';

/** Доля рабочего времени срока, после которой срок считается близким: осталось меньше 20% (FR-SLA-06). */
export const SOON_SHARE = 0.2;

/**
 * Момент, с которого срок близок (slaPhase отвечает 'soon'): от создания прошло больше 80% рабочего времени срока.
 * Лишняя минута делает неравенство строгим: в этот момент и позже, до самого срока, осталось меньше 20%.
 * Срока нет или он короче минуты: null.
 */
export function soonMoment(start: Date, due: Date | null, cal: Calendar): Date | null {
  if (!due) return null;
  const total = workingMinutesBetween(start, due, cal);
  if (total <= 1) return null;
  const at = addWorkingMinutes(start, Math.floor(total * (1 - SOON_SHARE)) + 1, cal);
  return at.getTime() < due.getTime() ? at : null;
}

/**
 * С какого момента показывать "скоро" на экране, который считает время сам (таймер чата). У срока в несколько минут
 * минуты расчёта целые и отдельного момента нет: slaPhase называет близкой последнюю минуту, её и показываем.
 */
export function soonFrom(start: Date, due: Date | null, cal: Calendar): Date | null {
  return due && (soonMoment(start, due, cal) ?? new Date(due.getTime() - 60_000));
}

/** Состояние срока (UX-A-08): нарушен, скоро (осталось меньше 20% рабочего времени срока, FR-SLA-06), спокойно. */
export function slaPhase(due: Date | null, start: Date, now: Date, cal: Calendar): SlaPhase {
  if (!due) return 'calm';
  if (now.getTime() >= due.getTime()) return 'breached';
  const left = workingMinutesBetween(now, due, cal);
  // "Скоро", когда всего рабочего времени срока больше left / SOON_SHARE: дальше этого предела считать не нужно. У
  // давнего обращения со сроком впереди полный счёт проходил календарь за годы на каждой строке очереди.
  const bound = Math.ceil(left / SOON_SHARE) + 1;
  const total = workingMinutesBetween(start, due, cal, bound);
  return total > 0 && left < total * SOON_SHARE ? 'soon' : 'calm';
}
