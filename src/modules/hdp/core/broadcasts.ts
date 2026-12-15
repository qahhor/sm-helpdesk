import 'server-only';
import { and, desc, eq, ne } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import type { BroadcastKind } from '../pref';
import { broadcasts } from '../schema';

// Модуль hdp, слой core: запросы рассылок (план HDP1, часть З, К3: запросы из api в core).

export type BroadcastRecord = typeof broadcasts.$inferSelect;

/** Рассылка по идентификатору; lock: под блокировкой строки (подтверждение). Нет такой: null. */
export async function broadcastTx(tx: Tx, broadcastId: string, opts: { lock?: boolean } = {}): Promise<BroadcastRecord | null> {
  const query = tx.select().from(broadcasts).where(eq(broadcasts.broadcastId, broadcastId)).limit(1);
  const [row] = opts.lock ? await query.for('update') : await query;
  return row ?? null;
}

/** Свой черновик того же вида по проблеме под блокировкой (план HDP1, Д, Б1). Нет: null. */
export async function ownDraftTx(tx: Tx, key: { problemId: string; authorId: string; kind: BroadcastKind }): Promise<Pick<BroadcastRecord, 'broadcastId' | 'sourceLocale' | 'body'> | null> {
  const [row] = await tx
    .select({ broadcastId: broadcasts.broadcastId, sourceLocale: broadcasts.sourceLocale, body: broadcasts.body })
    .from(broadcasts)
    .where(and(eq(broadcasts.problemId, key.problemId), eq(broadcasts.authorId, key.authorId), eq(broadcasts.kind, key.kind), eq(broadcasts.status, 'draft')))
    .orderBy(desc(broadcasts.createdOn))
    .limit(1)
    .for('update');
  return row ?? null;
}

/** Новый текст своего черновика: прежние машинные переводы к нему не относятся и снимаются. */
export async function rewriteDraftTx(tx: Tx, broadcastId: string, text: { locale: Locale; body: string }): Promise<void> {
  await tx.update(broadcasts).set({ sourceLocale: text.locale, body: { [text.locale]: text.body }, machine: {} }).where(eq(broadcasts.broadcastId, broadcastId));
}

export async function insertDraftTx(tx: Tx, values: { problemId: string; authorId: string; kind: BroadcastKind; locale: Locale; body: string }): Promise<string> {
  const [row] = await tx
    .insert(broadcasts)
    .values({ problemId: values.problemId, authorId: values.authorId, kind: values.kind, sourceLocale: values.locale, body: { [values.locale]: values.body } })
    .returning({ broadcastId: broadcasts.broadcastId });
  return row!.broadcastId;
}

/** Подтверждение черновика: тексты, получатели на этот момент, статус queued. Уже не черновик: ничего. */
export async function queueDraftTx(
  tx: Tx,
  broadcastId: string,
  values: { body: Partial<Record<Locale, string>>; recipientIds: string[]; recipients: number; orgs: number },
): Promise<void> {
  // audit-exempt: журнал problem.broadcast_confirmed пишет confirmBroadcast в той же транзакции
  await tx
    .update(broadcasts)
    .set({ body: values.body, recipientIds: values.recipientIds, recipientsCount: values.recipients, orgCount: values.orgs, confirmedOn: new Date(), status: 'queued' })
    .where(and(eq(broadcasts.broadcastId, broadcastId), eq(broadcasts.status, 'draft')));
}

/** Подтверждённые рассылки проблемы, новые сверху (вкладка "Обновления"). Черновики не читаются. */
export async function confirmedBroadcastsTx(tx: Tx, problemId: string): Promise<BroadcastRecord[]> {
  return tx
    .select()
    .from(broadcasts)
    .where(and(eq(broadcasts.problemId, problemId), ne(broadcasts.status, 'draft')))
    .orderBy(desc(broadcasts.createdOn));
}
