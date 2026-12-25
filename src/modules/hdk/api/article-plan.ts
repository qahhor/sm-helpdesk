import 'server-only';
import { eq, sql } from 'drizzle-orm';
import { withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdc/api';
import { articleByNumberTx } from '../core/editor';
import { levelTx } from '../core/spaces';
import { HdkError } from '../error';
import { KB_LEVELS } from '../pref';
import { kbArticles } from '../schema';

// Модуль hdk, слой api: владелец, пометка актуальности и дата архива статьи для вкладки "Свойства" (план HDK3, Ж1).
// Только чтение: меняют их прежние точки входа setOwner, sendToVerification и scheduleArchive со своими проверками.

export type ArticlePlan = { ownerId: string | null; needsReview: boolean; archiveAt: Date | null; replacedBy: number | null; canPlan: boolean };

export async function articlePlan(ctx: StaffContext, number: number): Promise<ArticlePlan | null> {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
  return withActor(ctx.actor, async (tx) => {
    // В подзапросе имя внешней таблицы написано явно: Drizzle в запросе к одной таблице снимает его с колонки.
    const article = await articleByNumberTx(tx, number);
    if (!article || article.status !== 'active') return null;
    const [row] = await tx
      .select({ archiveAt: kbArticles.archiveAt, needsReview: sql<boolean>`${kbArticles.needsReviewReason} is not null`, replacedBy: sql<string | null>`(select r.number from hdk_articles r where r.article_id = hdk_articles.replaced_by_id)` })
      .from(kbArticles).where(eq(kbArticles.articleId, article.articleId)).limit(1);
    if (!row) return null;
    return { ownerId: article.ownerId, needsReview: row.needsReview, archiveAt: row.archiveAt, replacedBy: row.replacedBy === null ? null : Number(row.replacedBy), canPlan: (await levelTx(tx, article.spaceId)) >= KB_LEVELS.publisher };
  });
}
