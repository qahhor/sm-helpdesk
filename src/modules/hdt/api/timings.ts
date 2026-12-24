import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { adminGuards, readSetting, readSettings, writeSettingTx } from '@/modules/hdc/api';
import type { StaffContext } from '@/modules/hdu/api';
import { HdtError } from '../error';
import { parseInput } from '../input';
import {
  AUTOCLOSE_RESOLVED_SETTING,
  AUTOCLOSE_WAITING_SETTING,
  DAY_SETTING_MAX,
  DAY_SETTING_MIN,
  DAY_SETTINGS_DEFAULT,
  NOTIFY_SOON_SETTING,
  PICKUP_SETTING,
  SALES_SLA_DEFAULT_MIN,
  SALES_SLA_SETTING,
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
  const data = parseInput(timingsInput, input);
  await withActor(ctx.actor, async (tx) => {
    for (const key of Object.keys(CODES) as (keyof Timings)[]) await writeSettingTx(tx, CODES[key], data[key]);
    if (data.notifySoon !== undefined) await writeSettingTx(tx, NOTIFY_SOON_SETTING, data.notifySoon);
  });
}

// --- Срок "взять в работу" после передачи на вторую линию (FR-LINE-06; решение 0040, пункт 4) ---

const PICKUP_PRIORITIES = ['p1', 'p2', 'p3', 'p4'] as const;
export type PickupMinutes = Record<(typeof PICKUP_PRIORITIES)[number], number | null>;

/** Рабочих минут от 1 до 100 000 или пусто: тогда действует срок первого ответа этого приоритета. */
const pickupValue = z.preprocess((value) => (value === '' || value === null || value === undefined ? null : value), z.coerce.number().int().min(1).max(100_000).nullable());
const pickupInput = z.object({ p1: pickupValue, p2: pickupValue, p3: pickupValue, p4: pickupValue }).strict();

export async function readPickup(ctx: StaffContext): Promise<PickupMinutes> {
  requireAdmin(ctx);
  const setting = await readSetting(PICKUP_SETTING);
  const saved = setting && typeof setting === 'object' && !Array.isArray(setting) ? (setting as Record<string, unknown>) : {};
  return Object.fromEntries(PICKUP_PRIORITIES.map((priority) => [priority, pickupValue.safeParse(saved[priority]).data ?? null])) as PickupMinutes;
}

/** Сохраняет только заданные приоритеты: остальным срок считается от срока первого ответа (pickupMinutes). */
export async function savePickup(ctx: StaffContext, input: unknown): Promise<void> {
  requireFreshAdmin(ctx);
  const data = parseInput(pickupInput, input);
  const value = Object.fromEntries(PICKUP_PRIORITIES.filter((priority) => data[priority] !== null).map((priority) => [priority, data[priority]]));
  await withActor(ctx.actor, (tx) => writeSettingTx(tx, PICKUP_SETTING, value));
}

// --- Мини-игра, пока клиент ждёт ответа в живом чате (план GAME1, решение 0460) ---

export type WaitGame = { enabled: boolean; seconds: number };

const waitGameValue = z.object({
  enabled: z.boolean(),
  seconds: z.coerce.number().int().min(WAIT_GAME_SECONDS_MIN).max(WAIT_GAME_SECONDS_MAX),
});
const waitGameInput = z.object({ enabled: z.boolean(), seconds: waitGameValue.shape.seconds }).strict();

/** Сохранённое значение или значение по умолчанию (выключено): испорченная строка игру не включает. */
export const parseWaitGame = (value: unknown): WaitGame => waitGameValue.safeParse(value).data ?? { ...WAIT_GAME_DEFAULT };

export async function readWaitGame(ctx: StaffContext): Promise<WaitGame> {
  requireAdmin(ctx);
  return parseWaitGame(await readSetting(WAIT_GAME_SETTING));
}

/** Включение и порог одной записью с журналом (settings.changed): администратор со свежим входом. */
export async function saveWaitGame(ctx: StaffContext, input: unknown): Promise<void> {
  requireFreshAdmin(ctx);
  const data = parseInput(waitGameInput, input);
  await withActor(ctx.actor, (tx) => writeSettingTx(tx, WAIT_GAME_SETTING, data));
}

/** Порог в секундах для полосы чата клиента или null: игра выключена. Читает система (клиенту таблица закрыта). */
export async function waitGameAfter(): Promise<number | null> {
  const setting = parseWaitGame(await readSetting(WAIT_GAME_SETTING));
  return setting.enabled ? setting.seconds : null;
}

// --- Срок первого ответа линии продаж (EXT1-5, решение 0348; ответ владельца 2) ---

/** Рабочих минут от 1 до 480 (8 часов): столько же принимает расчёт сроков (salesSlaMinutes). */
const salesMinutes = z.coerce.number().int().min(1).max(480);
const salesSlaInput = z.object({ minutes: salesMinutes }).strict();

export async function readSalesSla(ctx: StaffContext): Promise<number> {
  requireAdmin(ctx);
  const parsed = salesMinutes.safeParse(await readSetting(SALES_SLA_SETTING));
  return parsed.success ? parsed.data : SALES_SLA_DEFAULT_MIN;
}

/** Срок продаж с записью журнала; действует на новые и пересчитанные сроки обращений продаж. */
export async function saveSalesSla(ctx: StaffContext, input: unknown): Promise<void> {
  requireFreshAdmin(ctx);
  const data = parseInput(salesSlaInput, input);
  await withActor(ctx.actor, (tx) => writeSettingTx(tx, SALES_SLA_SETTING, data.minutes));
}
