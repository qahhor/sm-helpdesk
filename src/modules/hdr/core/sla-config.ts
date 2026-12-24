import 'server-only';
import { and, eq, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { type Actor, type StaffActor, withActor } from '@/db/with-actor';
import { writeAudit } from '@/modules/hdc/api';
import { DEFAULT_CALENDAR_CODE, DEFAULT_SLA_POLICIES, DEFAULT_TIMEZONE, DEFAULT_WEEK } from '../pref';
import { businessCalendars, type DayNames, slaCategoryPolicies, slaPolicies, type SpecialDays, type WeekHours } from '../schema';

// Модуль hdr, слой core: сроки SLA и рабочий календарь (ТЗ, раздел 7.4, FR-SLA-01, FR-SLA-12; план M3, задача 2).
// Значения по умолчанию в pref.ts, строка таблицы действует вместо них (решение 0032). Читает любой актор. Меняет
// только администратор: роль проверяет слой api, а база повторяет проверку политикой.

export type Priority = 'p1' | 'p2' | 'p3' | 'p4';
export type SlaPolicy = { firstResponseMinutes: number; resolutionMinutes: number | null; resolutionDays: number | null; clock: 'business' | '24x7' };
/**
 * Тот же вид, что Calendar в src/modules/hdt/sla.ts: модуль hdt получает календарь готовым к расчёту. Особые дни и
 * названия дней с UX3 (решение 0316): названия расчёт не читает, они для экрана настроек.
 */
export type SlaCalendar = {
  timeZone: string;
  week: Record<0 | 1 | 2 | 3 | 4 | 5 | 6, [string, string] | null>;
  holidays: string[];
  specialDays: SpecialDays;
  dayNames: DayNames;
};
/** Категория организации-клиента (hdu_organizations.category). */
export type ClientCategory = 'A' | 'B' | 'C' | 'D';
export const CLIENT_CATEGORIES: readonly ClientCategory[] = ['A', 'B', 'C', 'D'];
/** Сроки категории вместо общих (план SQ1, решение 0424): режим отсчёта и календарь остаются от общего срока приоритета. */
export type SlaTarget = Pick<SlaPolicy, 'firstResponseMinutes' | 'resolutionMinutes' | 'resolutionDays'>;
export type SlaCategoryTargets = Partial<Record<ClientCategory, Partial<Record<Priority, SlaTarget>>>>;
/** categories: сроки по категории клиента; нет категории или приоритета: общий срок (решение 0424). */
export type SlaConfig = { policies: Record<Priority, SlaPolicy>; calendar: SlaCalendar; categories?: SlaCategoryTargets };

/** Срок приоритета для организации категории: срок категории, если задан, с режимом отсчёта общего срока. */
export function slaPolicyFor(config: SlaConfig, priority: Priority, category: ClientCategory | null | undefined): SlaPolicy {
  const base = config.policies[priority];
  const target = category ? config.categories?.[category]?.[priority] : undefined;
  return target ? { ...base, firstResponseMinutes: target.firstResponseMinutes, resolutionMinutes: target.resolutionMinutes, resolutionDays: target.resolutionDays } : base;
}

const DAYS = [0, 1, 2, 3, 4, 5, 6] as const;
const PRIORITIES: readonly Priority[] = ['p1', 'p2', 'p3', 'p4'];

const defaultWeek = (): SlaCalendar['week'] =>
  Object.fromEntries(DAYS.map((day) => [day, DEFAULT_WEEK[day] ? [...DEFAULT_WEEK[day]] : null])) as SlaCalendar['week'];
const defaultPolicy = (priority: Priority): SlaPolicy => ({ ...DEFAULT_SLA_POLICIES[priority] });

const toWeek = (hours: WeekHours): SlaCalendar['week'] =>
  Object.fromEntries(DAYS.map((day) => [day, hours[String(day) as keyof WeekHours] ?? null])) as SlaCalendar['week'];
const fromWeek = (week: SlaCalendar['week']): WeekHours =>
  Object.fromEntries(DAYS.map((day) => [String(day), week[day] ?? null])) as WeekHours;

/** Объект с ключами-датами по порядку: одинаковый вид на экране и в журнале. */
function sortedKeys<T>(value: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)));
}

/** Записи года из объекта по датам и остальные годы отдельно. */
function splitYear<T>(value: Record<string, T>, prefix: string): { year: Record<string, T>; rest: Record<string, T> } {
  const entries = Object.entries(value);
  return {
    year: sortedKeys(Object.fromEntries(entries.filter(([date]) => date.startsWith(prefix)))),
    rest: Object.fromEntries(entries.filter(([date]) => !date.startsWith(prefix))),
  };
}

/**
 * Прочитанные настройки по объекту транзакции (план HDR1, Г; решение 0540): досчёт сроков пересчитывает до сотни
 * обращений в одной транзакции и без этого читал бы одни и те же три таблицы на каждое. Живёт не дольше транзакции
 * (WeakMap по её объекту), между запросами ничего не хранится; данных клиентов здесь нет, это настройки поддержки.
 * Функции записи настроек ниже сбрасывают запомненное своей транзакции.
 */
const readInTx = new WeakMap<Tx, SlaConfig>();

/** Сроки и календарь внутри уже открытой транзакции: для пересчёта сроков обращения в той же транзакции. */
export async function readSlaConfig(tx: Tx): Promise<SlaConfig> {
  const known = readInTx.get(tx);
  if (known) return structuredClone(known);
  const config = await readSlaConfigFresh(tx);
  readInTx.set(tx, config);
  return structuredClone(config);
}

async function readSlaConfigFresh(tx: Tx): Promise<SlaConfig> {
  // Независимые наборы одного снимка. Даже без календаря возвращаются сроки приоритетов и категорий.
  const result = await tx.execute<{
    calendar: Pick<typeof businessCalendars.$inferSelect, 'timezone' | 'weekHours' | 'holidays' | 'specialDays' | 'dayNames'> | null;
    policies: (SlaPolicy & { priority: Priority })[];
    categories: (SlaTarget & { category: ClientCategory; priority: Priority })[];
  }>(sql`
    select
      (select json_build_object('timezone', timezone, 'weekHours', week_hours, 'holidays', holidays,
                                'specialDays', special_days, 'dayNames', day_names)
         from ${businessCalendars} where code = ${DEFAULT_CALENDAR_CODE} limit 1) as calendar,
      (select coalesce(json_agg(json_build_object(
          'priority', priority, 'firstResponseMinutes', first_response_minutes,
          'resolutionMinutes', resolution_minutes, 'resolutionDays', resolution_days, 'clock', clock
        ) order by priority), '[]'::json) from ${slaPolicies}) as policies,
      (select coalesce(json_agg(json_build_object(
          'category', category, 'priority', priority, 'firstResponseMinutes', first_response_minutes,
          'resolutionMinutes', resolution_minutes, 'resolutionDays', resolution_days
        ) order by category, priority), '[]'::json) from ${slaCategoryPolicies}) as categories`);
  const { calendar, policies: rows, categories: categoryRows } = result.rows[0]!;
  const categories: SlaCategoryTargets = {};
  for (const row of categoryRows)
    categories[row.category] = { ...categories[row.category], [row.priority]: { firstResponseMinutes: row.firstResponseMinutes, resolutionMinutes: row.resolutionMinutes, resolutionDays: row.resolutionDays } };
  const policies = Object.fromEntries(
    PRIORITIES.map((priority) => {
      const row = rows.find((r) => r.priority === priority);
      return [
        priority,
        row
          ? { firstResponseMinutes: row.firstResponseMinutes, resolutionMinutes: row.resolutionMinutes, resolutionDays: row.resolutionDays, clock: row.clock }
          : defaultPolicy(priority),
      ];
    }),
  ) as Record<Priority, SlaPolicy>;
  return {
    policies,
    categories,
    calendar: calendar
      ? { timeZone: calendar.timezone, week: toWeek(calendar.weekHours), holidays: [...calendar.holidays].sort(), specialDays: sortedKeys(calendar.specialDays), dayNames: sortedKeys(calendar.dayNames) }
      : { timeZone: DEFAULT_TIMEZONE, week: defaultWeek(), holidays: [], specialDays: {}, dayNames: {} },
  };
}

/** Строка календаря по умолчанию: создаётся с графиком раздела 7.4, если её ещё нет. Под блокировкой строки. */
async function lockCalendar(tx: Tx) {
  await tx
    .insert(businessCalendars)
    .values({ code: DEFAULT_CALENDAR_CODE, timezone: DEFAULT_TIMEZONE, weekHours: fromWeek(defaultWeek()) })
    .onConflictDoNothing({ target: businessCalendars.code });
  const [row] = await tx.select().from(businessCalendars).where(eq(businessCalendars.code, DEFAULT_CALENDAR_CODE)).for('update');
  if (!row) throw new Error('hdr: календарь не создан');
  return row;
}

export function loadSlaConfigTx(actor: Actor): Promise<SlaConfig> {
  return withActor(actor, readSlaConfig);
}

export async function saveSlaPolicyTx(staff: StaffActor, priority: Priority, policy: SlaPolicy): Promise<void> {
  await withActor(staff, async (tx) => {
    const calendar = await lockCalendar(tx);
    const before = (await readSlaConfig(tx)).policies[priority];
    await tx
      .insert(slaPolicies)
      .values({ priority, ...policy, calendarId: calendar.calendarId })
      .onConflictDoUpdate({
        target: slaPolicies.priority,
        set: { firstResponseMinutes: policy.firstResponseMinutes, resolutionMinutes: policy.resolutionMinutes, resolutionDays: policy.resolutionDays, clock: policy.clock },
      });
    await writeAudit(tx, { action: 'sla.policy_changed', objectType: 'sla_policy', objectId: priority, diff: { priority, from: before, to: policy } });
    readInTx.delete(tx);
  });
}

/**
 * Сроки четырёх приоритетов одной транзакцией (план UX3, решение 0316): одна форма на экране, запись в журнал только
 * по изменённым приоритетам.
 */
export async function saveSlaPoliciesTx(staff: StaffActor, policies: Record<Priority, SlaPolicy>): Promise<void> {
  await withActor(staff, async (tx) => {
    const calendar = await lockCalendar(tx);
    const before = (await readSlaConfig(tx)).policies;
    for (const priority of PRIORITIES) {
      const policy = policies[priority];
      if (JSON.stringify(before[priority]) === JSON.stringify(policy)) continue;
      await tx
        .insert(slaPolicies)
        .values({ priority, ...policy, calendarId: calendar.calendarId })
        .onConflictDoUpdate({
          target: slaPolicies.priority,
          set: { firstResponseMinutes: policy.firstResponseMinutes, resolutionMinutes: policy.resolutionMinutes, resolutionDays: policy.resolutionDays, clock: policy.clock },
        });
      await writeAudit(tx, { action: 'sla.policy_changed', objectType: 'sla_policy', objectId: priority, diff: { priority, from: before[priority], to: policy } });
    }
    readInTx.delete(tx);
  });
}

export async function saveCalendarTx(staff: StaffActor, calendar: Pick<SlaCalendar, 'timeZone' | 'week'>): Promise<void> {
  await withActor(staff, async (tx) => {
    const before = await lockCalendar(tx);
    await tx
      .update(businessCalendars)
      .set({ timezone: calendar.timeZone, weekHours: fromWeek(calendar.week) })
      .where(eq(businessCalendars.calendarId, before.calendarId));
    await writeAudit(tx, {
      action: 'sla.calendar_changed',
      objectType: 'business_calendar',
      objectId: before.calendarId,
      diff: { from: { timeZone: before.timezone, week: before.weekHours }, to: { timeZone: calendar.timeZone, week: fromWeek(calendar.week) } },
    });
    readInTx.delete(tx);
  });
}

/**
 * Заменяет праздники, особые дни и названия одного года, остальные годы не трогает. Одна запись журнала на год
 * (решение 0316): особые дни и названия в той же записи `sla.holidays_changed`.
 */
export async function saveHolidaysTx(staff: StaffActor, year: number, dates: string[], special: SpecialDays = {}, names: DayNames = {}): Promise<void> {
  await withActor(staff, async (tx) => {
    const before = await lockCalendar(tx);
    const prefix = `${year}-`;
    const holidays = [...before.holidays.filter((date) => !date.startsWith(prefix)), ...dates].sort();
    const oldSpecial = splitYear(before.specialDays, prefix);
    const oldNames = splitYear(before.dayNames, prefix);
    await tx
      .update(businessCalendars)
      .set({ holidays, specialDays: sortedKeys({ ...oldSpecial.rest, ...special }), dayNames: sortedKeys({ ...oldNames.rest, ...names }) })
      .where(eq(businessCalendars.calendarId, before.calendarId));
    await writeAudit(tx, {
      action: 'sla.holidays_changed',
      objectType: 'business_calendar',
      objectId: before.calendarId,
      diff: {
        year,
        from: before.holidays.filter((date) => date.startsWith(prefix)).sort(),
        to: [...dates].sort(),
        special: { from: oldSpecial.year, to: sortedKeys(special) },
        names: { from: oldNames.year, to: sortedKeys(names) },
      },
    });
    readInTx.delete(tx);
  });
}

/**
 * Сроки одной категории клиента (план SQ1, решение 0424): null у приоритета снимает срок категории, действует общий.
 * Журнал по каждому изменённому приоритету в той же транзакции.
 */
export async function saveSlaCategoryTx(staff: StaffActor, category: ClientCategory, targets: Record<Priority, SlaTarget | null>): Promise<void> {
  await withActor(staff, async (tx) => {
    await lockCalendar(tx);
    const before = (await readSlaConfig(tx)).categories?.[category] ?? {};
    for (const priority of PRIORITIES) {
      const next = targets[priority];
      const prev = before[priority] ?? null;
      if (JSON.stringify(prev) === JSON.stringify(next)) continue;
      if (next === null)
        await tx.delete(slaCategoryPolicies).where(and(eq(slaCategoryPolicies.category, category), eq(slaCategoryPolicies.priority, priority)));
      else
        await tx
          .insert(slaCategoryPolicies)
          .values({ category, priority, ...next })
          .onConflictDoUpdate({ target: [slaCategoryPolicies.category, slaCategoryPolicies.priority], set: { ...next } });
      await writeAudit(tx, { action: 'sla.category_policy_changed', objectType: 'sla_policy', objectId: `${category}:${priority}`, diff: { category, priority, from: prev, to: next } });
    }
    readInTx.delete(tx);
  });
}
