import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { type StaffActor, type SystemActor, withActor } from '@/db/with-actor';
import { writeAudit } from '@/modules/hdc/api';
import type { ChannelAccount } from '../adapter';
import { testChannelEnabled } from '../adapters/test';
import type { AccountKind, AccountStatus } from '../pref';
import { channelAccounts, channelInbound } from '../schema';

// Модуль hdh, слой core: аккаунты каналов (план C0, решения 4, 5, 17; CH-20). Ключ вебхука случайный, в базе только
// его sha256; полный адрес администратор видит один раз при создании. Включение и выключение пишется в журнал аудита
// в той же транзакции. Вид test создаётся только при включённой заглушке канала.

export const webhookKeyHash = (key: string) => createHash('sha256').update(key, 'utf8').digest('hex');
const KEY_SHAPE = /^[A-Za-z0-9_-]{43}$/;

const SELECT = {
  accountId: channelAccounts.accountId,
  kind: channelAccounts.kind,
  name: channelAccounts.name,
  config: channelAccounts.config,
  secretRef: channelAccounts.secretRef,
  status: channelAccounts.status,
};

/** Аккаунт по ключу из адреса вебхука. Ключ не того вида или чужой: null, без различия причин (C-T1). */
export async function accountByWebhookKey(actor: SystemActor, key: string): Promise<ChannelAccount | null> {
  if (!KEY_SHAPE.test(key)) return null;
  const rows = await withActor(actor, (tx) => tx.select(SELECT).from(channelAccounts).where(eq(channelAccounts.webhookKeyHash, webhookKeyHash(key))).limit(1));
  return rows[0] ?? null;
}

export async function accountById(actor: SystemActor, accountId: string): Promise<ChannelAccount | null> {
  const rows = await withActor(actor, (tx) => tx.select(SELECT).from(channelAccounts).where(eq(channelAccounts.accountId, accountId)).limit(1));
  return rows[0] ?? null;
}

export type CreatedAccount = { accountId: string; webhookKey: string };

/**
 * Новый аккаунт заглушки канала (план C0, решение 2). Делает администратор под своим актором: политика базы
 * пускает только его. Заглушка выключена (production): null.
 */
export async function createTestAccountTx(actor: StaffActor, name: string): Promise<CreatedAccount | null> {
  if (!testChannelEnabled()) return null;
  const webhookKey = randomBytes(32).toString('base64url');
  return withActor(actor, async (tx) => {
    const [row] = await tx
      .insert(channelAccounts)
      .values({ kind: 'test' satisfies AccountKind, name, webhookKeyHash: webhookKeyHash(webhookKey), secretRef: 'TEST_CHANNEL_SECRET' })
      .returning({ accountId: channelAccounts.accountId });
    if (!row) throw new Error('hdh: аккаунт не создан');
    await writeAudit(tx, { action: 'channel.account_created', objectType: 'channel_account', objectId: row.accountId, diff: { kind: 'test', name } });
    return { accountId: row.accountId, webhookKey };
  });
}

/** Включение и выключение аккаунта (CH-20). Состояние не изменилось или аккаунта нет: false. */
export async function setAccountStatusTx(actor: StaffActor, accountId: string, status: AccountStatus): Promise<boolean> {
  return withActor(actor, async (tx) => {
    const current = (await tx.select({ status: channelAccounts.status }).from(channelAccounts).where(eq(channelAccounts.accountId, accountId)).limit(1).for('update'))[0];
    if (!current || current.status === status) return false;
    await tx.update(channelAccounts).set({ status }).where(eq(channelAccounts.accountId, accountId));
    await writeAudit(tx, { action: 'channel.account_changed', objectType: 'channel_account', objectId: accountId, diff: { status: { from: current.status, to: status } } });
    return true;
  });
}

export type AccountRow = { accountId: string; kind: AccountKind; name: string; status: AccountStatus; lastInboundOn: Date | null; messages30d: number };

/** Аккаунты для экрана "Каналы": состояние, последний приём, сообщений за 30 дней (сырые события хранятся 30 дней). */
export async function listAccounts(actor: StaffActor, system: SystemActor, now: Date): Promise<AccountRow[]> {
  const accounts = await withActor(actor, (tx) =>
    tx
      .select({ accountId: channelAccounts.accountId, kind: channelAccounts.kind, name: channelAccounts.name, status: channelAccounts.status, lastInboundOn: channelAccounts.lastInboundOn })
      .from(channelAccounts)
      .orderBy(desc(channelAccounts.createdOn))
      .limit(100),
  );
  if (accounts.length === 0) return [];
  // Сырые события читает только система; счёт без текста событий.
  const since = new Date(now.getTime() - 30 * 86_400_000);
  const counts = await withActor(system, (tx) =>
    tx
      .select({ accountId: channelInbound.accountId, n: sql<number>`count(*)::int` })
      .from(channelInbound)
      .where(and(eq(channelInbound.result, 'message'), gte(channelInbound.receivedOn, since)))
      .groupBy(channelInbound.accountId),
  );
  const byId = new Map(counts.map((c) => [c.accountId, c.n]));
  return accounts.map((a) => ({ ...a, messages30d: byId.get(a.accountId) ?? 0 }));
}
