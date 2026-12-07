import 'server-only';
import { and, eq, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { type SystemActor, withActor } from '@/db/with-actor';
import { readSetting } from '@/modules/hdc/api';
import { WA_LIMIT_SETTING, WA_PRICES_SETTING } from '../pref';
import { channelUsage } from '../schema';

// Модуль hdh, слой core: учёт платных сообщений WhatsApp и предел расходов (веха C5; ТЗ 19.8, CH-34, C-T10; план C5,
// решение 6; ответ владельца 0270, п. 2). Платное доставленное сообщение (отметка Meta pricing.billable) прибавляет
// единицу к строке месяца и категории и цену категории из настроек. Предел в долларах на месяц задаёт администратор;
// без предела учёт идёт, остановки нет (условие запуска 19.20: предел задан).

/** Первый день текущего месяца по UTC в виде YYYY-MM-01. */
export const monthOf = (now: Date) => `${now.toISOString().slice(0, 7)}-01`;

/** Цены категорий в долларах за сообщение из настройки { service: 0.004, utility: 0.006, ... }. */
export async function waPrices(): Promise<Record<string, number>> {
  const value = await readSetting(WA_PRICES_SETTING);
  if (!value || typeof value !== 'object') return {};
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter((e): e is [string, number] => typeof e[1] === 'number' && e[1] >= 0 && e[1] < 10));
}

/** Предел расходов на месяц в долларах или null (не задан). */
export async function waLimit(): Promise<number | null> {
  const value = await readSetting(WA_LIMIT_SETTING);
  return typeof value === 'number' && value > 0 && value < 1_000_000 ? value : null;
}

/**
 * Платное доставленное сообщение: строка месяца и категории. Возвращает расходы месяца после записи.
 * once: отметка "уже посчитано" в той же транзакции, что прибавляет счётчик; false: сообщение посчитано раньше,
 * счётчик не меняется, результат null. Сбой записи счётчика откатывает и отметку: повтор посчитает.
 */
export async function recordBillableTx(system: SystemActor, input: { accountId: string; category: string; now: Date }, once?: (tx: Tx) => Promise<boolean>): Promise<number | null> {
  const category = /^[a-z_]{1,40}$/.test(input.category.toLowerCase()) ? input.category.toLowerCase() : 'unknown';
  const price = (await waPrices())[category] ?? 0;
  const month = monthOf(input.now);
  return withActor(system, async (tx) => {
    if (once && !(await once(tx))) return null;
    await tx
      .insert(channelUsage)
      .values({ accountId: input.accountId, month, category, count: 1, estCost: String(price) })
      .onConflictDoUpdate({ target: [channelUsage.accountId, channelUsage.month, channelUsage.category], set: { count: sql`${channelUsage.count} + 1`, estCost: sql`${channelUsage.estCost} + ${price}` } });
    const [row] = await tx
      .select({ total: sql<string>`coalesce(sum(${channelUsage.estCost}), 0)` })
      .from(channelUsage)
      .where(and(eq(channelUsage.accountId, input.accountId), eq(channelUsage.month, month)));
    return Number(row?.total ?? 0);
  });
}

/** Расходы номера за месяц. */
export async function monthSpendTx(system: SystemActor, accountId: string, now: Date): Promise<number> {
  const [row] = await withActor(system, (tx) =>
    tx
      .select({ total: sql<string>`coalesce(sum(${channelUsage.estCost}), 0)` })
      .from(channelUsage)
      .where(and(eq(channelUsage.accountId, accountId), eq(channelUsage.month, monthOf(now)))),
  );
  return Number(row?.total ?? 0);
}

/** Предел достигнут: WhatsApp больше ничего не отправляет до нового месяца или поднятия предела. */
export async function spendLimitReached(system: SystemActor, accountId: string, now: Date): Promise<boolean> {
  const limit = await waLimit();
  return limit !== null && (await monthSpendTx(system, accountId, now)) >= limit;
}
