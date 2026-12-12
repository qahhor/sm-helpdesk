import 'server-only';
import * as z from 'zod';
import { and, asc, eq, ne } from 'drizzle-orm';
import { type SystemActor, withActor } from '@/db/with-actor';
import { FRESH_SIGN_IN_SEC, isFresh, writeSettingTx } from '@/modules/hdc/api';
import type { StaffContext } from '@/modules/hdu/api';
import { monthOf, waLimit, waPrices } from '../core/usage';
import { HdhError } from '../error';
import { TRANSCRIPTION_USAGE_CATEGORY, WA_LIMIT_SETTING, WA_PRICES_SETTING } from '../pref';
import { channelUsage } from '../schema';
import { getWhatsApp } from '../whatsapp';
import { primaryAccount } from '../core/accounts';
import { whatsappFor } from '../core/whatsapp-clients';

// Модуль hdh, слой api: WhatsApp на экране "Настройки > Каналы" (веха C5; ТЗ 19.14 "WhatsApp: номер ... расходы ...
// шаблонов: 4", CH-33, CH-34; план C5, решения 5, 6, 9). Расходы месяца по категориям, цены категорий и предел видит и
// меняет только администратор; изменение цен и предела пишется в журнал аудита общим событием настроек.

const SYSTEM: SystemActor = { type: 'system', job: 'channel.whatsapp' };
export const WA_CATEGORIES = ['service', 'utility', 'marketing', 'authentication'] as const;
export type WaCategory = (typeof WA_CATEGORIES)[number];

export type WhatsAppOverview = {
  enabled: boolean;
  connected: boolean;
  month: string;
  usage: { category: string; count: number; cost: number }[];
  spent: number;
  limit: number | null;
  prices: Record<WaCategory, number>;
};

function requireAdmin(ctx: StaffContext): void {
  if (ctx?.actor?.type !== 'staff' || ctx.actor.staffRole !== 'admin') throw new HdhError('forbidden');
}

export async function whatsappOverview(ctx: StaffContext, now: Date = new Date()): Promise<WhatsAppOverview> {
  requireAdmin(ctx);
  // Расходы и предел по основному номеру (решение 0340); у каждого номера учёт свой.
  const account = await primaryAccount(SYSTEM, 'whatsapp_number');
  const month = monthOf(now);
  const rows = account
    ? await withActor(ctx.actor, (tx) =>
        tx
          .select({ category: channelUsage.category, count: channelUsage.count, cost: channelUsage.estCost })
          .from(channelUsage)
          // Секунды расшифровки голосовых ведутся в том же учёте аккаунта, но это не платные сообщения (проверка C7, С3).
          .where(and(eq(channelUsage.accountId, account.accountId), eq(channelUsage.month, month), ne(channelUsage.category, TRANSCRIPTION_USAGE_CATEGORY)))
          .orderBy(asc(channelUsage.category)),
      )
    : [];
  const usage = rows.map((r) => ({ category: r.category, count: r.count, cost: Number(r.cost) }));
  const prices = await waPrices();
  return {
    enabled: account ? (await whatsappFor(account)).enabled : getWhatsApp().enabled,
    connected: Boolean(account),
    month,
    usage,
    spent: usage.reduce((sum, r) => sum + r.cost, 0),
    limit: await waLimit(),
    prices: Object.fromEntries(WA_CATEGORIES.map((c) => [c, prices[c] ?? 0])) as Record<WaCategory, number>,
  };
}

const money = z.coerce.number().min(0).max(10);
const billingInput = z.strictObject({
  limit: z.union([z.literal(''), z.coerce.number().positive().max(999_999)]),
  ...Object.fromEntries(WA_CATEGORIES.map((c) => [c, money])),
});

/** Цены категорий и предел на месяц (CH-34). Пустой предел снимает его (условие запуска 19.20 требует задать). */
export async function saveWhatsAppBilling(ctx: StaffContext, input: unknown): Promise<void> {
  requireAdmin(ctx);
  if (!isFresh(ctx, new Date(), FRESH_SIGN_IN_SEC)) throw new HdhError('stale_session');
  const parsed = billingInput.safeParse(input);
  if (!parsed.success) throw new HdhError('invalid_input');
  const data = parsed.data as Record<string, number | ''>;
  const prices = Object.fromEntries(WA_CATEGORIES.map((c) => [c, data[c] as number]));
  await withActor(ctx.actor, async (tx) => {
    await writeSettingTx(tx, WA_PRICES_SETTING, prices);
    await writeSettingTx(tx, WA_LIMIT_SETTING, data.limit === '' ? null : data.limit);
  });
}
