import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { adminGuards, readSetting, readSettings, writeSettingTx } from '@/modules/hdc/api';
import type { StaffContext } from '@/modules/hdu/api';
import { HdtError } from '../error';
import {
  AUTOCLOSE_RESOLVED_SETTING,
  AUTOCLOSE_WAITING_SETTING,
  CALLBACK_SLA_DEFAULT_MIN,
  CALLBACK_SLA_SETTING,
  DAY_SETTING_MAX,
  DAY_SETTING_MIN,
  DAY_SETTINGS_DEFAULT,
  LIVE_SLA_DEFAULT_MIN,
  LIVE_SLA_SETTING,
  NOTIFY_SOON_SETTING,
  PICKUP_SETTING,
  SALES_SLA_DEFAULT_MIN,
  SALES_SLA_SETTING,
  UNIDENTIFIED_BIND_DEFAULT_HOURS,
  UNIDENTIFIED_BIND_SETTING,
  UPDATE_DUE_SETTING,
  WAIT_GAME_DEFAULT,
  WAIT_GAME_SECONDS_MAX,
  WAIT_GAME_SECONDS_MIN,
  WAIT_GAME_SETTING,
  WAITING_REMINDER_SETTING,
} from '../pref';

// Модуль hdt, слой api: сроки напоминаний и автозакрытия (решение 24 вехи M4, FR-SLA-09, FR-TK-15). Задаёт администратор
// в рабочих днях от 1 до 30, их читают напоминание клиенту, автозакрытие и напоминание о регулярном обновлении.

export type Timings = { waitingReminderDays: number; autocloseResolvedDays: number; autocloseWaitingDays: number; updateIntervalDays: number };

const CODES = {
  waitingReminderDays: WAITING_REMINDER_SETTING,
  autocloseResolvedDays: AUTOCLOSE_RESOLVED_SETTING,
  autocloseWaitingDays: AUTOCLOSE_WAITING_SETTING,
  updateIntervalDays: UPDATE_DUE_SETTING,
} as const;

const day = z.coerce.number().int().min(DAY_SETTING_MIN).max(DAY_SETTING_MAX);
const timingsInput = z.object({ waitingReminderDays: day, autocloseResolvedDays: day, autocloseWaitingDays: day, updateIntervalDays: day, notifySoon: z.boolean().optional() }).strict();

/** Значения по умолчанию из ТЗ: подписи на экране настроек. */
export const TIMINGS_DEFAULT: Timings = {
  waitingReminderDays: DAY_SETTINGS_DEFAULT[WAITING_REMINDER_SETTING],
  autocloseResolvedDays: DAY_SETTINGS_DEFAULT[AUTOCLOSE_RESOLVED_SETTING],
  autocloseWaitingDays: DAY_SETTINGS_DEFAULT[AUTOCLOSE_WAITING_SETTING],
  updateIntervalDays: DAY_SETTINGS_DEFAULT[UPDATE_DUE_SETTING],
};

/** Проверка администратора общая для всех модулей (решение 0656). */
const { requireAdmin, requireFreshAdmin } = adminGuards(HdtError);

export async function readTimings(ctx: StaffContext): Promise<Timings> {
  requireAdmin(ctx);
  // Все сроки одной выборкой (проверка качества, Q3).
  const keys = Object.keys(CODES) as (keyof Timings)[];
  const values = await readSettings(keys.map((key) => CODES[key]));
  return Object.fromEntries(
    keys.map((key) => {
      const value = values.get(CODES[key]);
      return [key, day.safeParse(value).success ? Number(value) : TIMINGS_DEFAULT[key]] as const;
    }),
  ) as Timings;
}

/** Уведомлять ли исполнителя о близком сроке (FR-SLA-06, решение 0666). */
export async function readSoonNotice(ctx: StaffContext): Promise<boolean> {
  requireAdmin(ctx);
  return (await readSetting(NOTIFY_SOON_SETTING)) !== false;
}

/** Четыре срока и уведомление о близком сроке одной транзакцией, журнал пишет изменённые. */
export async function saveTimings(ctx: StaffContext, input: unknown): Promise<void> {
  requireFreshAdmin(ctx);
  const parsed = timingsInput.safeParse(input);
  if (!parsed.success) throw new HdtError('invalid_input', { fields: [...new Set(parsed.error.issues.map((issue) => issue.path.join('.')))] });
  const data = parsed.data;
  await withActor(ctx.actor, async (tx) => {
    for (const key of Object.keys(CODES) as (keyof Timings)[]) await writeSettingTx(tx, CODES[key], data[key]);
    if (data.notifySoon !== undefined) await writeSettingTx(tx, NOTIFY_SOON_SETTING, data.notifySoon);
  });
}

// --- Сроки линий и каналов одной формой (план HDR2, 1.1 и 1.2) ---
// "Взять в работу" после передачи на вторую линию (FR-LINE-06; решение 0040, пункт 4), первый ответ продаж (решение 0348),
// живой чат, перезвон и "Неопознанные" (ТЗ 19.18, решение 85), мини-игра ожидания (план GAME1, решение 0460).

const PICKUP_PRIORITIES = ['p1', 'p2', 'p3', 'p4'] as const;
export type PickupMinutes = Record<(typeof PICKUP_PRIORITIES)[number], number | null>;
export type WaitGame = { enabled: boolean; seconds: number };
export type LineTimings = { pickup: PickupMinutes; sales: number; live: number; callback: number; unidentified: number; waitGame: WaitGame };

export const LINE_TIMINGS_DEFAULT = { sales: SALES_SLA_DEFAULT_MIN, live: LIVE_SLA_DEFAULT_MIN, callback: CALLBACK_SLA_DEFAULT_MIN, unidentified: UNIDENTIFIED_BIND_DEFAULT_HOURS } as const;
/** Пределы те же, что принимает расчёт (core/sla.ts, api/unidentified.ts): значение вне их он заменил бы умолчанием. */
export const LINE_TIMINGS_RANGE = { sales: [1, 480], live: [1, 120], callback: [5, 480], unidentified: [1, 72] } as const;
const SETTING_OF = { sales: SALES_SLA_SETTING, live: LIVE_SLA_SETTING, callback: CALLBACK_SLA_SETTING, unidentified: UNIDENTIFIED_BIND_SETTING } as const;
type Single = keyof typeof SETTING_OF;
const SINGLES = Object.keys(SETTING_OF) as Single[];

/** Число из формы: пустая строка это ошибка, а не ноль. */
const whole = (min: number, max: number) => z.preprocess((value) => (value === '' ? undefined : value), z.coerce.number().int().min(min).max(max));
const single = (key: Single) => whole(LINE_TIMINGS_RANGE[key][0], LINE_TIMINGS_RANGE[key][1]);

/** Рабочих минут от 1 до 100 000 или пусто: тогда действует срок первого ответа этого приоритета. */
const pickupValue = z.preprocess((value) => (value === '' || value === null || value === undefined ? null : value), z.coerce.number().int().min(1).max(100_000).nullable());
const waitGameValue = z.object({ enabled: z.boolean(), seconds: whole(WAIT_GAME_SECONDS_MIN, WAIT_GAME_SECONDS_MAX) });
const lineTimingsInput = z.strictObject({
  pickup: z.strictObject({ p1: pickupValue, p2: pickupValue, p3: pickupValue, p4: pickupValue }),
  sales: single('sales'),
  live: single('live'),
  callback: single('callback'),
  unidentified: single('unidentified'),
  waitGame: waitGameValue.strict(),
});

/** Сохранённое значение или значение по умолчанию (выключено): испорченная строка игру не включает. */
export const parseWaitGame = (value: unknown): WaitGame => waitGameValue.safeParse(value).data ?? { ...WAIT_GAME_DEFAULT };

function parsePickup(value: unknown): PickupMinutes {
  const saved = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  return Object.fromEntries(PICKUP_PRIORITIES.map((priority) => [priority, pickupValue.safeParse(saved[priority]).data ?? null])) as PickupMinutes;
}

export async function readLineTimings(ctx: StaffContext): Promise<LineTimings> {
  requireAdmin(ctx);
  const values = await readSettings([PICKUP_SETTING, WAIT_GAME_SETTING, ...Object.values(SETTING_OF)]);
  const singles = Object.fromEntries(SINGLES.map((key) => [key, single(key).safeParse(values.get(SETTING_OF[key])).data ?? LINE_TIMINGS_DEFAULT[key]])) as Record<Single, number>;
  return { pickup: parsePickup(values.get(PICKUP_SETTING)), ...singles, waitGame: parseWaitGame(values.get(WAIT_GAME_SETTING)) };
}

/**
 * Все сроки одной транзакцией, журнал пишет только изменённые. Отказ invalid_input называет поля формы: sales,
 * pickup.p1, waitGame.seconds. Новые сроки действуют на новые расчёты (решение 0032).
 */
export async function saveLineTimings(ctx: StaffContext, input: unknown): Promise<void> {
  requireFreshAdmin(ctx);
  const parsed = lineTimingsInput.safeParse(input);
  if (!parsed.success) throw new HdtError('invalid_input', { fields: [...new Set(parsed.error.issues.map((issue) => issue.path.join('.')))] });
  const { pickup, waitGame, ...singles } = parsed.data;
  // Хранятся только заданные приоритеты: остальным срок считается от срока первого ответа (pickupMinutes).
  const given = Object.fromEntries(PICKUP_PRIORITIES.filter((priority) => pickup[priority] !== null).map((priority) => [priority, pickup[priority]]));
  await withActor(ctx.actor, async (tx) => {
    await writeSettingTx(tx, PICKUP_SETTING, given);
    for (const key of SINGLES) await writeSettingTx(tx, SETTING_OF[key], singles[key]);
    await writeSettingTx(tx, WAIT_GAME_SETTING, waitGame);
  });
}

/** Порог в секундах для полосы чата клиента или null: игра выключена. Читает система (клиенту таблица закрыта). */
export async function waitGameAfter(): Promise<number | null> {
  const setting = parseWaitGame(await readSetting(WAIT_GAME_SETTING));
  return setting.enabled ? setting.seconds : null;
}
