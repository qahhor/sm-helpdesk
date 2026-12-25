import 'server-only';
import { and, asc, desc, eq, inArray, or, sql } from 'drizzle-orm';
import type { ListCursor } from '../list-cursor';
import { cursorTime, microsOf } from './list-page';
import type { Tx } from '@/db/client';
import { searchText } from '@/db/search';
import type { Locale } from '@/i18n/locales';
import { safeParseSolutionDoc, type SolutionDoc } from '../doc-schema';
import { HdkError } from '../error';
import { type ArticleStatus, KB_AUDIENCES, type KbAudience, REUSABLE_LIST_LIMIT, type VersionState } from '../pref';
import { collectReusableBlockIds } from '../reusable-node';
import { kbArticleVersions, kbPublished, kbReusableBlocks, kbReusableBlockVersions } from '../schema';
import { type ArticleRow, articleByNumberTx } from './editor';
import { buildCopyTx, saveCopyTx } from './published-copy';
import { originalPublishedTx } from './publish';

// Модуль hdk, слой core: повторно используемые блоки внутри withActor (веха K1, задача 6; KB-27, KB-66; решение 0206).
// Что актору видно и что он может менять, решают политики и триггеры миграции 0152; слой api проверяет уровень ещё раз
// до записи, чтобы ответить "нет прав", а не "не найдено". Использования блока пишет только база (триггер версий
// статьи), поэтому любой путь записи документа статьи (редактор, возврат версии, перевод) держит их верными.

/** Ширина аудитории: internal 0, clients 1, public 2 (app.audience_rank в базе на единицу больше, порядок тот же). */
export const audienceRank = (audience: KbAudience): number => KB_AUDIENCES.indexOf(audience);

export type BlockRow = {
  blockId: string;
  spaceId: string;
  name: string;
  audience: KbAudience;
  originalLocale: Locale;
  status: ArticleStatus;
  modifiedOn: Date;
};

const blockColumns = {
  blockId: kbReusableBlocks.blockId,
  spaceId: kbReusableBlocks.spaceId,
  name: kbReusableBlocks.name,
  audience: kbReusableBlocks.audience,
  originalLocale: kbReusableBlocks.originalLocale,
  status: kbReusableBlocks.status,
  modifiedOn: kbReusableBlocks.modifiedOn,
};

/** Видимые актору блоки, новые изменения первыми. */
export async function blocksTx(tx: Tx, filter: {
  spaceId?: string;
  ids?: readonly string[];
  forAudience?: KbAudience;
  terms?: { term: string; spaceIds: string[]; audiences: KbAudience[] }[];
  /** Строки после курсора (план HDK3, Ж3). */
  after?: ListCursor;
  limit?: number;
} = {}): Promise<(BlockRow & { micros: string })[]> {
  if (filter.ids && filter.ids.length === 0) return [];
  const where = [
    filter.spaceId ? eq(kbReusableBlocks.spaceId, filter.spaceId) : undefined,
    filter.ids ? inArray(kbReusableBlocks.blockId, [...filter.ids]) : undefined,
    filter.forAudience ? eq(kbReusableBlocks.status, 'active') : undefined,
    filter.forAudience ? inArray(kbReusableBlocks.audience, KB_AUDIENCES.slice(audienceRank(filter.forAudience))) : undefined,
    ...(filter.terms ?? []).map(({ term, spaceIds, audiences }) => or(
      searchText(kbReusableBlocks.name, term),
      spaceIds.length ? inArray(kbReusableBlocks.spaceId, spaceIds) : undefined,
      audiences.length ? inArray(kbReusableBlocks.audience, audiences) : undefined,
    )),
    filter.after ? sql`(${kbReusableBlocks.modifiedOn}, ${kbReusableBlocks.blockId}) < (${cursorTime(filter.after)}, ${filter.after.key}::uuid)` : undefined,
  ];
  return tx
    .select({ ...blockColumns, micros: microsOf(kbReusableBlocks.modifiedOn) })
    .from(kbReusableBlocks)
    .where(and(...where))
    .orderBy(desc(kbReusableBlocks.modifiedOn), desc(kbReusableBlocks.blockId))
    .limit(filter.limit ?? REUSABLE_LIST_LIMIT);
}

export async function blockByIdTx(tx: Tx, blockId: string, opts: { lock?: boolean } = {}): Promise<BlockRow | null> {
  const query = tx.select(blockColumns).from(kbReusableBlocks).where(eq(kbReusableBlocks.blockId, blockId)).limit(1);
  const [row] = opts.lock ? await query.for('update') : await query;
  return row ?? null;
}

/** Подписи ссылок сохранённого документа под RLS, без версий и ограничения списка подбора. */
export async function blockNamesTx(tx: Tx, ids: string[]) {
  return tx.select({ blockId: kbReusableBlocks.blockId, name: kbReusableBlocks.name })
    .from(kbReusableBlocks).where(inArray(kbReusableBlocks.blockId, ids)).limit(ids.length);
}

export type BlockVersionRow = { versionId: string; locale: Locale; number: number; state: VersionState; doc: unknown; modifiedOn: Date };

/** Версии блока: язык, затем новые первыми. */
export async function blockVersionsTx(tx: Tx, blockId: string): Promise<BlockVersionRow[]> {
  return tx
    .select({
      versionId: kbReusableBlockVersions.versionId,
      locale: kbReusableBlockVersions.locale,
      number: kbReusableBlockVersions.number,
      state: kbReusableBlockVersions.state,
      doc: kbReusableBlockVersions.doc,
      modifiedOn: kbReusableBlockVersions.modifiedOn,
    })
    .from(kbReusableBlockVersions)
    .where(eq(kbReusableBlockVersions.blockId, blockId))
    .orderBy(asc(kbReusableBlockVersions.locale), desc(kbReusableBlockVersions.number));
}

/** Языки и состояния версий нескольких блоков одним запросом, без документов (план HDK2, М19). */
export async function blockLanguagesTx(tx: Tx, blockIds: readonly string[]): Promise<Map<string, { locale: Locale; state: VersionState }[]>> {
  const out = new Map<string, { locale: Locale; state: VersionState }[]>();
  if (blockIds.length === 0) return out;
  const rows = await tx
    .select({ blockId: kbReusableBlockVersions.blockId, locale: kbReusableBlockVersions.locale, state: kbReusableBlockVersions.state })
    .from(kbReusableBlockVersions)
    .where(inArray(kbReusableBlockVersions.blockId, [...blockIds]));
  for (const row of rows) out.set(row.blockId, [...(out.get(row.blockId) ?? []), { locale: row.locale, state: row.state }]);
  return out;
}

export type UsageRow = { articleId: string; number: number; locale: Locale; state: VersionState; audience: KbAudience; spaceId: string };

/** Использования блока в видимых актору статьях: статья, язык и состояние версии. */
export async function blockUsagesTx(tx: Tx, blockId: string): Promise<UsageRow[]> {
  const result = await tx.execute<{ article_id: string; number: string; locale: Locale; state: VersionState; audience: KbAudience; space_id: string }>(sql`
    select a.article_id, a.number, u.locale, v.state, a.audience, a.space_id
      from hdk_reusable_block_usages u
      join hdk_articles a on a.article_id = u.article_id
      join hdk_article_versions v on v.version_id = u.version_id
     where u.block_id = ${blockId}::uuid
     order by a.number, u.locale, v.state`);
  return result.rows.map((row) => ({ articleId: row.article_id, number: Number(row.number), locale: row.locale, state: row.state, audience: row.audience, spaceId: row.space_id }));
}

/** Число использований блоков в видимых статьях (список блоков). */
export async function usageCountsTx(tx: Tx, blockIds: readonly string[]): Promise<Map<string, number>> {
  if (blockIds.length === 0) return new Map();
  const result = await tx.execute<{ block_id: string; articles: string }>(sql`
    select u.block_id, count(distinct u.article_id) as articles from hdk_reusable_block_usages u
     where u.block_id in (${sql.join(
       blockIds.map((id) => sql`${id}::uuid`),
       sql`, `,
     )})
     group by u.block_id`);
  return new Map(result.rows.map((row) => [row.block_id, Number(row.articles)]));
}

export async function insertBlockTx(tx: Tx, input: { spaceId: string; name: string; audience: KbAudience; originalLocale: Locale }): Promise<string> {
  const [row] = await tx.insert(kbReusableBlocks).values(input).returning({ blockId: kbReusableBlocks.blockId });
  return row!.blockId;
}

/** Ложь: строку не изменила политика (нет прав) или её нет. */
export async function updateBlockTx(tx: Tx, blockId: string, input: { name?: string; audience?: KbAudience; status?: ArticleStatus }): Promise<boolean> {
  const rows = await tx.update(kbReusableBlocks).set(input).where(eq(kbReusableBlocks.blockId, blockId)).returning({ blockId: kbReusableBlocks.blockId });
  return rows.length > 0;
}

/** Черновик языка блока: правка прежнего черновика или новая версия со следующим номером. */
export async function saveBlockDraftTx(tx: Tx, blockId: string, locale: Locale, doc: SolutionDoc): Promise<{ versionId: string; number: number }> {
  const [draft] = await tx
    .select({ versionId: kbReusableBlockVersions.versionId, number: kbReusableBlockVersions.number })
    .from(kbReusableBlockVersions)
    .where(and(eq(kbReusableBlockVersions.blockId, blockId), eq(kbReusableBlockVersions.locale, locale), eq(kbReusableBlockVersions.state, 'draft')))
    .for('update');
  if (draft) {
    const updated = await tx.update(kbReusableBlockVersions).set({ doc }).where(eq(kbReusableBlockVersions.versionId, draft.versionId)).returning({ versionId: kbReusableBlockVersions.versionId });
    if (updated.length === 0) throw new HdkError('forbidden');
    return draft;
  }
  const [last] = await tx
    .select({ number: sql<number>`coalesce(max(${kbReusableBlockVersions.number}), 0)` })
    .from(kbReusableBlockVersions)
    .where(and(eq(kbReusableBlockVersions.blockId, blockId), eq(kbReusableBlockVersions.locale, locale)));
  const number = Number(last?.number ?? 0) + 1;
  const [row] = await tx.insert(kbReusableBlockVersions).values({ blockId, locale, number, doc }).returning({ versionId: kbReusableBlockVersions.versionId });
  return { versionId: row!.versionId, number };
}

/** Может ли актор опубликовать или архивировать блок (app.kb_reusable_publishable: уровень 4 во всех пространствах). */
export async function canPublishBlockTx(tx: Tx, blockId: string): Promise<boolean> {
  const result = await tx.execute<{ ok: boolean }>(sql`select app.kb_reusable_publishable(${blockId}::uuid) as ok`);
  return result.rows[0]?.ok === true;
}

/**
 * Правило четырёх глаз блока (находка B1, решение 0216): черновик языка блока, который использован в публичной статье
 * или подставлен в публичную копию, публикует не автор его текста. Ложь: актор писал этот черновик. Ту же проверку
 * держит триггер t_hdk_reusable_block_versions_review.
 */
export async function blockFourEyesTx(tx: Tx, blockId: string, locale: Locale): Promise<boolean> {
  const result = await tx.execute<{ ok: boolean }>(sql`
    select not (app.kb_reusable_public_use(${blockId}::uuid) and exists (
      select 1 from hdk_reusable_block_versions v
       where v.block_id = ${blockId}::uuid and v.locale = ${locale} and v.state = 'draft' and app.user_uuid() = any (v.author_ids))) as ok`);
  return result.rows[0]?.ok === true;
}

/**
 * Публикация черновика языка блока одной транзакцией: прежняя опубликованная версия становится прежней, черновик
 * опубликованным, копии для читателей всех статей с блоком на этом языке пересобираются (KB-66). Черновика нет: null.
 */
export async function publishBlockTx(tx: Tx, blockId: string, locale: Locale): Promise<{ versionNumber: number; articleIds: string[] } | null> {
  const [draft] = await tx
    .select({ versionId: kbReusableBlockVersions.versionId, number: kbReusableBlockVersions.number })
    .from(kbReusableBlockVersions)
    .where(and(eq(kbReusableBlockVersions.blockId, blockId), eq(kbReusableBlockVersions.locale, locale), eq(kbReusableBlockVersions.state, 'draft')))
    .for('update');
  if (!draft) return null;
  // audit-exempt: публикацию блока пишет вызывающий (hdk/api/reusable.ts) действием kb.reusable_published той же транзакцией
  await tx
    .update(kbReusableBlockVersions)
    .set({ state: 'superseded' })
    .where(and(eq(kbReusableBlockVersions.blockId, blockId), eq(kbReusableBlockVersions.locale, locale), eq(kbReusableBlockVersions.state, 'published')));
  // audit-exempt: то же действие kb.reusable_published у вызывающего
  const published = await tx.update(kbReusableBlockVersions).set({ state: 'published' }).where(eq(kbReusableBlockVersions.versionId, draft.versionId)).returning({ versionId: kbReusableBlockVersions.versionId });
  if (published.length === 0) throw new HdkError('forbidden');
  return { versionNumber: draft.number, articleIds: await rebuildCopiesTx(tx, blockId, locale) };
}

/**
 * Пересборка копий для читателей с блоком на языке: документ действующей опубликованной версии статьи заново проходит
 * шаги копии (подстановка блока, published-copy-steps/reusable.ts). Копию пишет только уровень 4 в пространстве статьи
 * (политика hdk_published); недописанная копия это отказ, а не тихий пропуск. Публичную копию база сверяет со сборкой
 * из версии и опубликованных блоков (триггер t_hdk_published_content_guard, решение 0218): пересборка проходит, потому
 * что даёт ровно эту сборку.
 */
export async function rebuildCopiesTx(tx: Tx, blockId: string, locale: Locale): Promise<string[]> {
  const copies = await tx
    .select({
      articleNumber: kbPublished.articleNumber,
      versionId: kbPublished.versionId,
      title: kbPublished.title,
      slug: kbPublished.slug,
      isMachine: kbPublished.isMachine,
      isOutdated: kbPublished.isOutdated,
    })
    .from(kbPublished)
    .where(and(eq(kbPublished.locale, locale), sql`${kbPublished.reusableBlockIds} @> array[${blockId}::uuid]`));
  const articleIds: string[] = [];
  for (const copy of copies) {
    const article = await articleByNumberTx(tx, copy.articleNumber);
    if (!article) throw new HdkError('forbidden');
    const [version] = await tx.select({ doc: kbArticleVersions.doc }).from(kbArticleVersions).where(eq(kbArticleVersions.versionId, copy.versionId)).limit(1);
    const doc = version ? safeParseSolutionDoc(version.doc) : null;
    if (!doc?.success) throw new HdkError('forbidden');
    const original = locale === article.originalLocale ? null : await originalPublishedTx(tx, article);
    const built = await buildCopyTx(tx, article, { versionId: copy.versionId, locale, title: copy.title, slug: copy.slug, isMachine: copy.isMachine, isOutdated: copy.isOutdated }, doc.data, original);
    await saveCopyTx(tx, article, locale, built);
    articleIds.push(article.articleId);
  }
  return articleIds;
}

/**
 * Блоки документа статьи можно вставить (до записи, ответ кодом): каждый виден автору и действует, аудитория блока не
 * уже статьи. База проверяет то же триггерами (миграция 0152).
 */
export async function assertBlocksUsableTx(tx: Tx, article: Pick<ArticleRow, 'audience'>, doc: SolutionDoc): Promise<void> {
  const ids = collectReusableBlockIds(doc);
  if (ids.length === 0) return;
  const rows = await blocksTx(tx, { ids });
  if (rows.length !== ids.length || rows.some((row) => row.status !== 'active')) throw new HdkError('invalid_input');
  if (rows.some((row) => audienceRank(row.audience) < audienceRank(article.audience))) throw new HdkError('conflict');
}
