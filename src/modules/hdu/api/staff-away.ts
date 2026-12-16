import 'server-only';
import { eq } from 'drizzle-orm';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { dayNumber } from '@/i18n/format';
import { TIME_ZONE } from '@/i18n/locales';
import { writeAudit } from '@/modules/hdc/api';
import { HduError } from '../error';
import { parseInput, uuidInput } from '../input';
import { STAFF_AWAY_MAX_DAYS } from '../pref';
import { staffAway } from '../schema';
import type { StaffContext } from './session';

// Модуль hdu, слой api: "Не назначать мне до" (HDW1, часть Ж; решение 0580). Сотрудник отмечает последний день, когда
// правила автоматизации не назначают ему обращения; администратор ставит и снимает отметку любому сотруднику. День
// считается по поясу портала. Каждое изменение пишет запись журнала в той же транзакции. Причина не хранится.

export { STAFF_AWAY_MAX_DAYS } from '../pref';

/** Сегодняшний день портала строкой ГГГГ-ММ-ДД: номер дня по стенным часам пояса портала. */
export function portalToday(now: Date = new Date()): string {
  return new Date(dayNumber(now, TIME_ZONE) * 86_400_000).toISOString().slice(0, 10);
}
/** День через n суток от дня day (без поясов: календарная арифметика). */
const plusDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** Настоящая календарная дата: 2026-02-30 не проходит. */
const realDay = (value: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(value) && plusDays(value, 0) === value;

const setInput = z.strictObject({
  /** Чья отметка. Не задан: своя. Чужую ставит только администратор. */
  userId: uuidInput.optional(),
  /** Последний день отсутствия. null: снять отметку. */
  until: z.string().refine(realDay).nullable(),
});

/** Сотрудник-человек: у AI-сотрудника свой тип актора, он сюда не проходит. */
function requireStaff(ctx: StaffContext) {
  const actor = ctx?.actor;
  if (actor?.type !== 'staff') throw new HduError('forbidden');
  return actor;
}

/**
 * Поставить, перенести или снять отметку. Дата не раньше сегодняшнего дня портала и не дальше STAFF_AWAY_MAX_DAYS
 * дней. Без изменений: без записи журнала. Отказы: forbidden (клиент, чужая отметка не администратором), invalid_input.
 */
export async function setStaffAway(ctx: StaffContext, input: unknown): Promise<void> {
  const actor = requireStaff(ctx);
  const data = parseInput(setInput, input);
  const userId = data.userId ?? actor.userId;
  if (userId !== actor.userId && actor.staffRole !== 'admin') throw new HduError('forbidden');
  const today = portalToday();
  if (data.until !== null && (data.until < today || data.until > plusDays(today, STAFF_AWAY_MAX_DAYS))) throw new HduError('invalid_input');
  await withActor(actor, async (tx) => {
    const [before] = await tx.select({ until: staffAway.awayUntil }).from(staffAway).where(eq(staffAway.userId, userId)).limit(1).for('update');
    const from = before?.until ?? null;
    if (from === data.until) return;
    if (data.until === null) await tx.delete(staffAway).where(eq(staffAway.userId, userId));
    else await tx.insert(staffAway).values({ userId, awayUntil: data.until }).onConflictDoUpdate({ target: staffAway.userId, set: { awayUntil: data.until } });
    await writeAudit(tx, { action: 'staff.away_changed', objectType: 'staff', objectId: userId, diff: { from, to: data.until } });
  });
}

/** Отметка сотрудника, если она ещё действует (последний день не прошёл), иначе null. Читает любой сотрудник. */
export async function readStaffAway(ctx: StaffContext, userId: unknown): Promise<string | null> {
  const actor = requireStaff(ctx);
  const id = uuidInput.safeParse(userId);
  if (!id.success) return null;
  const [row] = await withActor(actor, (tx) => tx.select({ until: staffAway.awayUntil }).from(staffAway).where(eq(staffAway.userId, id.data)).limit(1));
  return row && row.until >= portalToday() ? row.until : null;
}

/** Действующие отметки всех сотрудников (для списка у администратора): сотрудник, последний день. */
export async function listStaffAway(ctx: StaffContext): Promise<Map<string, string>> {
  const actor = requireStaff(ctx);
  const today = portalToday();
  const rows = await withActor(actor, (tx) => tx.select({ userId: staffAway.userId, until: staffAway.awayUntil }).from(staffAway));
  return new Map(rows.filter((row) => row.until >= today).map((row) => [row.userId, row.until]));
}

/** Предел поля даты в форме: сегодня и сегодня + STAFF_AWAY_MAX_DAYS. */
export function staffAwayBounds(now: Date = new Date()): { min: string; max: string } {
  const min = portalToday(now);
  return { min, max: plusDays(min, STAFF_AWAY_MAX_DAYS) };
}
