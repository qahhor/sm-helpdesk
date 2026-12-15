import 'server-only';
import * as z from 'zod';
import type { SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdc/api';
import { loadSlaConfig } from '@/modules/hdr/api';
import { articleByNumberTx, type ArticleRow } from '../core/editor';
import { confirmVerifiedTx, freshnessSweepTx, markExpiredTx, markNeedsReviewTx, setOwnerTx, type SweepReport } from '../core/freshness';
import { levelTx } from '../core/spaces';
import { HdkError } from '../error';
import { processReleaseReviews } from './release-publication';
import { ARTICLE_NUMBER_MAX, FRESHNESS_BATCH } from '../pref';
import type { Tx } from '@/db/client';
import { KB_LEVELS } from '../pref';

// Модуль hdk, слой api: актуальность статьи (веха K2, задача 5; KB-21, SK7; решения 16, 17 плана K2, решение 0213).
// Подтверждает владелец с уровнем автора или публикующий (уровень 4) пространства статьи; владельца меняет и на
// проверку отправляет публикующий. Права проверяет код и база (триггер t_hdk_articles_freshness_guard); журнал той же
// транзакцией. Ежедневная задача kb.freshness от system.

export type { SweepReport } from '../core/freshness';

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  return parsed.data;
}

const pgCode = (error: unknown): string | undefined => (error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : undefined);
const number = z.coerce.number().int().positive().max(ARTICLE_NUMBER_MAX);

/** Статья по номеру под актором сотрудника и его уровень в её пространстве; отказ базы это "нет прав". */
async function onArticle<T>(ctx: StaffContext, articleNumber: number, fn: (tx: Tx, article: ArticleRow, level: number, userId: string) => Promise<T>): Promise<T> {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
  const userId = ctx.actor.userId;
  try {
    return await withActor(ctx.actor, async (tx) => {
      const article = await articleByNumberTx(tx, articleNumber, { lock: true });
      if (!article || article.status !== 'active') throw new HdkError('not_found');
      return fn(tx, article, await levelTx(tx, article.spaceId), userId);
    });
  } catch (error) {
    if (pgCode(error) === '42501') throw new HdkError('forbidden');
    throw error;
  }
}

/** "Проверено": владелец с уровнем 2 или публикующий продлевает срок одним действием, пометка снимается. */
export async function confirmVerified(ctx: StaffContext, input: unknown): Promise<{ verifiedUntil: string | null }> {
  const data = parse(z.strictObject({ number }), input);
  return onArticle(ctx, data.number, async (tx, article, level, userId) => {
    if (level < KB_LEVELS.publisher && !(article.ownerId === userId && level >= KB_LEVELS.author)) throw new HdkError('forbidden');
    return { verifiedUntil: await confirmVerifiedTx(tx, article) };
  });
}

/** Новый владелец статьи: публикующий или сам владелец (уровень 2) передаёт её сотруднику с уровнем автора. */
export async function setOwner(ctx: StaffContext, input: unknown): Promise<void> {
  const data = parse(z.strictObject({ number, ownerId: z.uuid() }), input);
  const outcome = await onArticle(ctx, data.number, async (tx, article, level, userId) => {
    if (level < KB_LEVELS.publisher && !(level >= KB_LEVELS.author && article.ownerId === userId)) throw new HdkError('forbidden');
    return setOwnerTx(tx, article, data.ownerId);
  });
  if (outcome === 'not_author') throw new HdkError('invalid_input');
}

/** "На проверку актуальности" (KB-55): публикующий ставит пометку manual, владелец получает задачу. */
export async function sendToVerification(ctx: StaffContext, input: unknown): Promise<{ marked: boolean }> {
  const data = parse(z.strictObject({ number }), input);
  return onArticle(ctx, data.number, async (tx, article, level, userId) => {
    if (level < KB_LEVELS.publisher) throw new HdkError('forbidden');
    return { marked: (await markNeedsReviewTx(tx, { reason: 'manual', articleIds: [article.articleId] }, userId)) > 0 };
  });
}

/**
 * Ежедневная задача kb.freshness: рабочий календарь SLA для срока последующей проверки. Просроченные статьи помечаются
 * порциями по FRESHNESS_BATCH, каждая в своей транзакции (W15, строка A2.4; долг K2 B12); передача управляющим и
 * напоминания идут последней транзакцией. Сбой посреди дня оставляет помеченными готовые порции, следующий запуск
 * продолжает с остальных.
 */
export async function freshnessSweep(actor: SystemActor, now: Date = new Date(), opts: { batch?: number } = {}): Promise<SweepReport> {
  await processReleaseReviews(actor);
  const { calendar } = await loadSlaConfig(actor);
  const batch = Math.max(1, opts.batch ?? FRESHNESS_BATCH);
  let marked = 0;
  for (;;) {
    const done = await withActor(actor, (tx) => markExpiredTx(tx, now, batch));
    marked += done;
    if (done < batch) break;
  }
  const rest = await withActor(actor, (tx) => freshnessSweepTx(tx, now, calendar));
  return { ...rest, marked: marked + rest.marked };
}
