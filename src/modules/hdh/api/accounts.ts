import 'server-only';
import * as z from 'zod';
import type { SystemActor } from '@/db/with-actor';
import { FRESH_SIGN_IN_SEC, isFresh, type StaffContext } from '@/modules/hdc/api';
import { testChannelEnabled } from '../adapters/test';
import { type AccountRow, createTestAccountTx, listAccounts, setAccountStatusTx } from '../core/accounts';
import { HdhError } from '../error';
import { ACCOUNT_STATUSES } from '../pref';

// Модуль hdh, слой api: экран "Настройки > Каналы" (ТЗ 19.14; CH-20; план C0, решение 17). Видит и меняет только
// администратор портала; изменение со свежим входом, как настройки почты (ТЗ 14.3, решение 0014). Политики базы
// проверяют роль ещё раз.

export type { AccountRow };
export { isHdhError } from '../error';

const SYSTEM: SystemActor = { type: 'system', job: 'channel.settings' };

function requireAdmin(ctx: StaffContext): void {
  if (ctx?.actor?.type !== 'staff' || ctx.actor.staffRole !== 'admin') throw new HdhError('forbidden');
}

function requireFreshAdmin(ctx: StaffContext): void {
  requireAdmin(ctx);
  if (!isFresh(ctx, new Date(), FRESH_SIGN_IN_SEC)) throw new HdhError('stale_session');
}

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HdhError('invalid_input');
  return parsed.data;
}

export async function channelAccounts(ctx: StaffContext): Promise<{ accounts: AccountRow[]; testChannel: boolean }> {
  requireAdmin(ctx);
  return { accounts: await listAccounts(ctx.actor, SYSTEM, new Date()), testChannel: testChannelEnabled() };
}

/** Новый аккаунт заглушки канала. Адрес вебхука показывается один раз. */
export async function createTestChannel(ctx: StaffContext, input: unknown): Promise<{ accountId: string; webhookPath: string }> {
  requireFreshAdmin(ctx);
  const data = parse(z.object({ name: z.string().trim().min(1).max(100) }).strict(), input);
  const created = await createTestAccountTx(ctx.actor, data.name);
  if (!created) throw new HdhError('test_channel_off');
  return { accountId: created.accountId, webhookPath: `/api/webhooks/channels/${created.webhookKey}` };
}

export async function setChannelStatus(ctx: StaffContext, input: unknown): Promise<boolean> {
  requireFreshAdmin(ctx);
  const data = parse(z.object({ accountId: z.uuid(), status: z.enum(ACCOUNT_STATUSES) }).strict(), input);
  return setAccountStatusTx(ctx.actor, data.accountId, data.status);
}
