import 'server-only';
import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import { solutionBodyText } from '../checks';
import { type Block, safeParseSolutionDoc } from '../doc-schema';
import type { AnswerPick, KbArticleHit, OfferedPart } from '../kb-search-types';
import { isListedType } from '../pref';
import { type AnswerOfferedRef, kbAnswerCache, kbAnswers, kbPublished } from '../schema';

// Модуль hdk, слой core: чтение блоков опубликованных копий для ответа AI (веха K4, задача 6; ТЗ KB-46, 18.10;
// решение 11 плана K4). Каждая функция работает в транзакции вызывающего: части и блоки для модели и для показа
// читаются от имени спрашивающего, поэтому политика hdk_published отдаёт посетителю только public, клиенту public и
// clients. Чего читатель не видит, того здесь нет: ни во входе модели, ни в ответе.

/** Блок ответа: узел документа опубликованной копии как есть, по идентификатору. Рисует его DocView. */
export type AnswerBlock = { articleId: string; blockId: string; block: Block };

type CopyRow = { articleId: string; versionId: string; number: number; locale: Locale; title: string; blocks: Block[] };

/** Копии статей на языке выбора, видимые актору транзакции. Документ не по схеме: копии нет. */
async function copiesTx(tx: Tx, refs: readonly { articleId: string; locale: Locale }[]): Promise<Map<string, CopyRow>> {
  const ids = [...new Set(refs.map((ref) => ref.articleId))];
  const copies = new Map<string, CopyRow>();
  if (ids.length === 0) return copies;
  const wanted = new Set(refs.map((ref) => `${ref.articleId}_${ref.locale}`));
  const rows = await tx
    .select({ articleId: kbPublished.articleId, versionId: kbPublished.versionId, number: kbPublished.articleNumber, locale: kbPublished.locale, title: kbPublished.title, doc: kbPublished.doc })
    .from(kbPublished)
    .where(inArray(kbPublished.articleId, ids));
  for (const row of rows) {
    const key = `${row.articleId}_${row.locale}`;
    if (!wanted.has(key)) continue;
    const doc = safeParseSolutionDoc(row.doc);
    if (!doc.success) continue;
    copies.set(key, { articleId: row.articleId, versionId: row.versionId, number: row.number, locale: row.locale, title: row.title, blocks: doc.data.blocks });
  }
  return copies;
}

const textOf = (block: Block) => solutionBodyText({ version: 1, blocks: [block] });

/**
 * Части для модели по ссылкам найденного (статья, язык, часть, блоки): текст блоков из копии, видимой актору
 * транзакции. versionId в ссылке: часть берётся, только если копия той же версии (задача ответа после публикации
 * новой версии не покажет модели блоки, которых в показанной части уже нет). Заголовок раздела: текст блока
 * заголовка, с которого часть начинается.
 */
export async function offeredPartsTx(tx: Tx, refs: readonly (Omit<AnswerOfferedRef, 'versionId'> & { versionId?: string })[]): Promise<OfferedPart[]> {
  const copies = await copiesTx(tx, refs);
  const parts: OfferedPart[] = [];
  for (const ref of refs) {
    const copy = copies.get(`${ref.articleId}_${ref.locale}`);
    if (!copy || (ref.versionId && ref.versionId !== copy.versionId)) continue;
    const byId = new Map(copy.blocks.map((block) => [block.attrs.id, block]));
    const blocks = ref.blockIds.flatMap((id) => {
      const block = byId.get(id);
      return block ? [{ id, block }] : [];
    });
    if (blocks.length === 0) continue;
    const first = blocks[0]!.block;
    parts.push({
      articleId: copy.articleId,
      versionId: copy.versionId,
      number: copy.number,
      locale: copy.locale,
      title: copy.title,
      part: ref.part,
      heading: ref.part > 0 && first.type === 'heading' ? textOf(first) : null,
      blocks: blocks.map(({ id, block }) => ({ id, text: textOf(block) })),
    });
  }
  return parts;
}

/**
 * Блоки выбора из копий, видимых актору транзакции, в порядке выбора. Хоть одна статья не видна, версия копии другая
 * или блока в ней нет: пусто, то есть ответа нет (статья снята, сужена или изменена после выбора).
 */
export async function loadPublishedBlocksTx(tx: Tx, picks: readonly AnswerPick[]): Promise<AnswerBlock[]> {
  if (picks.length === 0) return [];
  const copies = await copiesTx(tx, picks);
  const out: AnswerBlock[] = [];
  for (const pick of picks) {
    const copy = copies.get(`${pick.articleId}_${pick.locale}`);
    if (!copy || copy.versionId !== pick.versionId || pick.blockIds.length === 0) return [];
    const byId = new Map(copy.blocks.map((block) => [block.attrs.id, block]));
    for (const blockId of pick.blockIds) {
      const block = byId.get(blockId);
      if (!block) return [];
      out.push({ articleId: pick.articleId, blockId, block });
    }
  }
  return out;
}

/**
 * Статьи для списка "ответа нет" и источников: копии, видимые актору транзакции, на языке ссылки, без повторов, в
 * порядке ссылок. Виды, которых нет в списках (фрагмент для AI), не возвращаются.
 */
export async function articleHitsTx(tx: Tx, refs: readonly { articleId: string; locale: Locale }[]): Promise<KbArticleHit[]> {
  const ids = [...new Set(refs.map((ref) => ref.articleId))];
  if (ids.length === 0) return [];
  const rows = await tx
    .select({
      articleId: kbPublished.articleId,
      number: kbPublished.articleNumber,
      slug: kbPublished.slug,
      title: kbPublished.title,
      summary: kbPublished.summary,
      locale: kbPublished.locale,
      type: kbPublished.type,
      audience: kbPublished.audience,
      isMachine: kbPublished.isMachine,
      isOutdated: kbPublished.isOutdated,
    })
    .from(kbPublished)
    .where(inArray(kbPublished.articleId, ids));
  const byKey = new Map(rows.map((row) => [`${row.articleId}_${row.locale}`, row]));
  const seen = new Set<string>();
  const hits: KbArticleHit[] = [];
  for (const ref of refs) {
    const row = byKey.get(`${ref.articleId}_${ref.locale}`);
    if (!row || seen.has(row.articleId) || !isListedType(row.type)) continue;
    seen.add(row.articleId);
    hits.push(row);
  }
  return hits;
}

/** Строка ответа по хешу токена; только своего вида спрашивающего и не старше окна опроса. Только система. */
export async function answerByTokenTx(tx: Tx, input: { answerId: string; tokenHash: string; actorKind: 'public' | 'client'; windowHours: number }) {
  const [row] = await tx
    .select()
    .from(kbAnswers)
    .where(
      and(
        eq(kbAnswers.answerId, input.answerId),
        eq(kbAnswers.pollTokenHash, input.tokenHash),
        eq(kbAnswers.actorKind, input.actorKind),
        sql`${kbAnswers.createdOn} > now() - make_interval(hours => ${input.windowHours})`,
      ),
    )
    .limit(1);
  return row ?? null;
}

/** Ночная очистка: ответы старше cutoff и истёкшие сохранённые ответы. Только система. */
export async function cleanupAnswersTx(tx: Tx, cutoff: Date): Promise<{ answers: number; cache: number }> {
  const answers = (await tx.delete(kbAnswers).where(lt(kbAnswers.createdOn, cutoff)).returning({ id: kbAnswers.answerId })).length;
  const cache = (await tx.delete(kbAnswerCache).where(lt(kbAnswerCache.expiresOn, sql`now()`)).returning({ id: kbAnswerCache.cacheId })).length;
  return { answers, cache };
}
