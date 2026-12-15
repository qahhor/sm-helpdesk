import 'server-only';
import { and, eq, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { writeAudit } from '@/modules/hdc/api';
import type { BulkAction, BulkRefusal, KbAudience, SpaceAudience } from '../pref';
import { kbArticles, kbArticleVersions } from '../schema';
import { type ArticleRow, articleByNumberTx, updateMetaTx } from './editor';
import { levelTx } from './spaces';
import { markNeedsReviewTx } from './freshness';
import { addArticleTagsTx, articleTagIdsTx, syncPublishedTagsTx } from './tags';
import { KB_LEVELS } from '../pref';

// Модуль hdk, слой core: массовые действия со статьями (веха K2, задача 8; KB-55; ТЗ 18.9 строка 4531; решение 20 плана
// K2, решение 0215). Одна транзакция на всё действие, каждая статья в своей точке сохранения: отказ базы по одной
// статье откатывает только её. Права проверяются по каждой статье так же, как в одиночном действии; итог
// перечисляет отказы. Журнал: строка одиночного действия по каждой изменённой статье и одна строка kb.bulk_action.

export type BulkResult = { done: number[]; refused: { number: number; reason: BulkRefusal }[] };
type Outcome = 'done' | 'unchanged' | BulkRefusal;

const pgCode = (error: unknown): string | undefined => (error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : undefined);

/** Отказ базы по статье: политика или триггер прав (нет прав), ограничение или ключ (не помещается). */
function refusalOf(error: unknown): BulkRefusal {
  const code = pgCode(error);
  if (code === '42501') return 'forbidden';
  if (code === '23514' || code === '23503' || code === '23505') return 'conflict';
  throw error;
}

async function eachTx(tx: Tx, numbers: readonly number[], fn: (sp: Tx, article: ArticleRow) => Promise<Outcome>): Promise<BulkResult> {
  const result: BulkResult = { done: [], refused: [] };
  for (const number of numbers) {
    const article = await articleByNumberTx(tx, number);
    if (!article) {
      result.refused.push({ number, reason: 'not_found' });
      continue;
    }
    let outcome: Outcome;
    try {
      outcome = await tx.transaction((sp) => fn(sp, article));
    } catch (error) {
      outcome = refusalOf(error);
    }
    if (outcome === 'done' || outcome === 'unchanged') result.done.push(number);
    else result.refused.push({ number, reason: outcome });
  }
  return result;
}

async function summaryTx(tx: Tx, action: BulkAction, total: number, result: BulkResult, extra: Record<string, unknown>): Promise<void> {
  await writeAudit(tx, { action: 'kb.bulk_action', objectType: 'solution', diff: { action, total, done: result.done.length, refused: result.refused.length, ...extra } });
}

const RANK: Record<KbAudience, number> = { internal: 0, clients: 1, public: 2 };

/** У статьи есть опубликованная версия хоть на одном языке: переносит только публикующий (решение 14 плана K2, B3). */
async function hasPublishedTx(tx: Tx, articleId: string): Promise<boolean> {
  const [row] = await tx
    .select({ one: sql<number>`1` })
    .from(kbArticleVersions)
    .where(and(eq(kbArticleVersions.articleId, articleId), eq(kbArticleVersions.state, 'published')))
    .limit(1);
  return row !== undefined;
}

/**
 * Перенести в пространство и раздел. Черновик без публикации: уровень автора (2) в исходном и целевом пространстве,
 * статья с опубликованной версией: уровень публикующего (4) в обоих. Статья шире аудитории пространства не переносится.
 */
export async function bulkMoveTx(
  tx: Tx,
  input: { numbers: readonly number[]; target: { spaceId: string; code: string; maxAudience: SpaceAudience }; sectionId: string | null },
): Promise<BulkResult> {
  const targetLevel = await levelTx(tx, input.target.spaceId);
  const result = await eachTx(tx, input.numbers, async (sp, article) => {
    if (article.status !== 'active') return 'forbidden';
    if (article.spaceId === input.target.spaceId && article.sectionId === input.sectionId) return 'unchanged';
    const need = (await hasPublishedTx(sp, article.articleId)) ? 4 : 2;
    if ((await levelTx(sp, article.spaceId)) < need || targetLevel < need) return 'forbidden';
    if (RANK[article.audience] > RANK[input.target.maxAudience]) return 'conflict';
    await updateMetaTx(sp, article, { moduleId: article.moduleId, audience: article.audience, spaceId: input.target.spaceId, sectionId: input.sectionId });
    return 'done';
  });
  await summaryTx(tx, 'move', input.numbers.length, result, { spaceCode: input.target.code, sectionId: input.sectionId });
  return result;
}

/**
 * Сменить владельца (KB-21): публикующий (4) любой статьи пространства или сам владелец с уровнем автора передаёт
 * статью. Новый владелец должен иметь уровень автора (2) в пространстве статьи: ему придут задачи актуальности.
 */
export async function bulkSetOwnerTx(tx: Tx, input: { numbers: readonly number[]; ownerId: string; userId: string }): Promise<BulkResult> {
  const result = await eachTx(tx, input.numbers, async (sp, article) => {
    if (article.status !== 'active') return 'forbidden';
    const level = await levelTx(sp, article.spaceId);
    if (level < KB_LEVELS.publisher && !(level >= KB_LEVELS.author && article.ownerId === input.userId)) return 'forbidden';
    const owner = await sp.execute<{ level: number }>(sql`select app.kb_user_level(${article.spaceId}::uuid, ${input.ownerId}::uuid) as level`);
    if (Number(owner.rows[0]?.level ?? 0) < KB_LEVELS.author) return 'owner_level';
    if (article.ownerId === input.ownerId) return 'unchanged';
    await sp.update(kbArticles).set({ ownerId: input.ownerId }).where(eq(kbArticles.articleId, article.articleId));
    await writeAudit(sp, { action: 'kb.owner_changed', objectType: 'solution', objectId: article.articleId, diff: { number: article.number, from: article.ownerId, to: input.ownerId } });
    return 'done';
  });
  await summaryTx(tx, 'owner', input.numbers.length, result, { ownerId: input.ownerId });
  return result;
}

/** Добавить тег (решение 0192): уровень автора; публикующий сразу меняет и теги копий для читателей. */
export async function bulkAddTagTx(tx: Tx, input: { numbers: readonly number[]; tagId: string }): Promise<BulkResult> {
  const result = await eachTx(tx, input.numbers, async (sp, article) => {
    const level = await levelTx(sp, article.spaceId);
    if (level < KB_LEVELS.author) return 'forbidden';
    if ((await articleTagIdsTx(sp, article.articleId)).includes(input.tagId)) return 'unchanged';
    await addArticleTagsTx(sp, article.articleId, [input.tagId]);
    const published = level >= KB_LEVELS.publisher && (await syncPublishedTagsTx(sp, article.articleId)) > 0;
    await writeAudit(sp, { action: 'kb.article_tagged', objectType: 'solution', objectId: article.articleId, diff: { number: article.number, added: [input.tagId], removed: [], published } });
    return 'done';
  });
  await summaryTx(tx, 'tag', input.numbers.length, result, { tagId: input.tagId });
  return result;
}

/**
 * "На проверку актуальности" (KB-55, KB-21; решение 0213): публикующий (4) ставит опубликованной действующей статье
 * пометку manual; владелец или управляющие получают задачу. Уже помеченная или неопубликованная статья: без изменений.
 */
export async function bulkSendToVerificationTx(tx: Tx, input: { numbers: readonly number[]; userId: string }): Promise<BulkResult> {
  const result = await eachTx(tx, input.numbers, async (sp, article) => {
    if (article.status !== 'active') return 'forbidden';
    if ((await levelTx(sp, article.spaceId)) < KB_LEVELS.publisher) return 'forbidden';
    return (await markNeedsReviewTx(sp, { reason: 'manual', articleIds: [article.articleId] }, input.userId)) > 0 ? 'done' : 'unchanged';
  });
  await summaryTx(tx, 'verify', input.numbers.length, result, {});
  return result;
}
