import 'server-only';
import { and, eq, lt } from 'drizzle-orm';
import { type SystemActor, withActor } from '@/db/with-actor';
import { logEvent } from '@/lib/log';
import { HdkError } from '../error';
import { kbArticleTranslations } from '../schema';

// Модуль hdk, слой api: обход зависших задач модели (план HDK2, К17; задача kb.ai_pending раз в 10 минут).
// ai_status = 'pending' пишется в транзакции запроса, а постановка задачи после неё не бросает (enqueue пишет сбой в
// журнал). Если задача так и не поставлена или процесс упал посреди неё, экран статьи вечно "готовится". Язык, чей
// pending не менялся дольше часа, обход переводит в failed: экран показывает сбой и кнопку повтора. Задача,
// которая всё же дойдёт позже, пишет свой итог поверх.

/** Срок, после которого pending считается зависшим: дольше трёх попыток задачи модели с паузами. */
export const AI_PENDING_STALE_MS = 60 * 60_000;

export async function sweepStaleAi(actor: SystemActor, now: Date = new Date()): Promise<{ failed: number }> {
  if (actor?.type !== 'system') throw new HdkError('forbidden');
  const rows = await withActor(actor, (tx) =>
    tx
      .update(kbArticleTranslations)
      .set({ aiStatus: 'failed' })
      .where(and(eq(kbArticleTranslations.aiStatus, 'pending'), lt(kbArticleTranslations.modifiedOn, new Date(now.getTime() - AI_PENDING_STALE_MS))))
      .returning({ articleId: kbArticleTranslations.articleId }),
  );
  if (rows.length > 0) logEvent('warn', 'kb.ai_pending_stale', { failed: rows.length });
  return { failed: rows.length };
}
