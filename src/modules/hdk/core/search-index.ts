import 'server-only';
import { and, asc, eq, gte, inArray, isNull, lt, notInArray, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { CleanupTarget } from '@/modules/hdc/api';
import type { Locale } from '@/i18n/locales';
import { safeParseSolutionDoc } from '../doc-schema';
import type { KbPart } from '../kb-search-types';
import { partsHash, splitParts } from '../parts';
import { type ArticleType, type KbAudience, PARTS_RULE_VERSION } from '../pref';
import { kbArticles, kbDeflectionEvents, kbPublished, kbSearchDocuments } from '../schema';

// Модуль hdk, слой core: поисковый индекс подсказки и справки (ТЗ 10.4; план M5, задача 9, решения 5 и 11; веха K4,
// задача 1: строка на "статью, язык и часть", parts.ts). Строки сняты с копии для читателей hdk_published: другого источника текста у индекса нет, поэтому текст
// обращения в индекс не попадает никогда (сотрудник может перенести его в решение только публикацией). Аудитория
// строки повторяет копию (составной внешний ключ с каскадом): решение "только через сотрудника" остаётся в индексе
// для поиска сотрудника (FR-AG-05), но клиент его не видит (политика RLS). Архив удаляет копию, а с ней строку индекса.
// Вектор считается отдельно, вне транзакции: ожидание сервиса векторов не держит соединение и блокировки.

/** Сколько знаков текста уходит в модель векторов: BGE-M3 обрезает вход сама, лишнее не нужно передавать. */
const EMBED_TEXT_MAX = 8000;

export type PendingEmbedding = { searchDocumentId: string; title: string; bodyText: string };

export const embeddingText = (row: { title: string; bodyText: string }): string => `${row.title}\n${row.bodyText}`.slice(0, EMBED_TEXT_MAX);

/** Копия для читателей одной статьи на одном языке: всё, что запись индекса копирует в строки частей. */
type IndexCopy = {
  publishedId: string;
  locale: Locale;
  audience: KbAudience;
  type: ArticleType;
  title: string;
  summary: string;
  bodyText: string;
  doc: unknown;
  spaceId: string;
  /** Время изменения копии текстом с микросекундами (Date их теряет): строка индекса помнит его для сверки (план HDK2, М29). */
  modifiedOn: string;
};

/**
 * Части копии (решение 2 плана K4). Документ копии проходит схему при публикации; если он её не проходит (копия
 * этапа 1, записанная до новой схемы), статья остаётся одной записью с текстом копии и без блоков: поиск её находит,
 * ответ из блоков по ней не собирается.
 */
export function copyParts(copy: Pick<IndexCopy, 'title' | 'summary' | 'bodyText' | 'doc'>): KbPart[] {
  const doc = safeParseSolutionDoc(copy.doc);
  return doc.success ? splitParts({ title: copy.title, summary: copy.summary, doc: doc.data }) : [{ part: 0, heading: null, blockIds: [], text: copy.bodyText }];
}

/**
 * Приводит строки индекса статьи к её копиям для читателей: строка на язык и часть (веха K4, задача 1), вставка и
 * обновление, лишние языки и лишние части удаляются, у архивной и неопубликованной статьи строк нет. Вектор
 * сбрасывается только у части с изменившимся заголовком или текстом. indexed это число копий (языков), removed число
 * удалённых строк. Возвращает строки без вектора.
 */
export async function syncArticleIndexTx(tx: Tx, articleId: string): Promise<{ indexed: number; removed: number; pending: PendingEmbedding[] }> {
  const [article] = await tx.select({ status: kbArticles.status, moduleId: kbArticles.moduleId }).from(kbArticles).where(eq(kbArticles.articleId, articleId)).limit(1);
  const copies: IndexCopy[] =
    article?.status === 'active'
      ? await tx
          .select({
            publishedId: kbPublished.publishedId,
            locale: kbPublished.locale,
            audience: kbPublished.audience,
            type: kbPublished.type,
            title: kbPublished.title,
            summary: kbPublished.summary,
            bodyText: kbPublished.bodyText,
            doc: kbPublished.doc,
            spaceId: kbPublished.spaceId,
            modifiedOn: sql<string>`${kbPublished.modifiedOn}::text`,
          })
          .from(kbPublished)
          .where(eq(kbPublished.articleId, articleId))
      : [];
  const ofArticle = and(eq(kbSearchDocuments.kind, 'article'), eq(kbSearchDocuments.refId, articleId));
  const removed = await tx
    .delete(kbSearchDocuments)
    .where(copies.length === 0 ? ofArticle : and(ofArticle, notInArray(kbSearchDocuments.locale, copies.map((c) => c.locale))))
    .returning({ id: kbSearchDocuments.searchDocumentId });
  let removedParts = 0;
  for (const copy of copies) {
    const parts = copyParts(copy);
    const sourceHash = partsHash(parts);
    // Раздел убран из статьи: его часть уходит из индекса вместе с вектором, а не остаётся с прежним текстом.
    const extra = await tx
      .delete(kbSearchDocuments)
      .where(and(ofArticle, eq(kbSearchDocuments.locale, copy.locale), gte(kbSearchDocuments.part, parts.length)))
      .returning({ id: kbSearchDocuments.searchDocumentId });
    removedParts += extra.length;
    for (const part of parts) {
      const row = {
        publishedId: copy.publishedId,
        moduleId: article?.moduleId ?? null,
        articleType: copy.type,
        audience: copy.audience,
        title: copy.title,
        bodyText: part.text,
        // Пространство копии (веха K0, решение 12): по нему политика скрывает строку от сотрудника с уровнем 0.
        spaceId: copy.spaceId,
        heading: part.heading,
        blockIds: part.blockIds,
        sourceHash,
        copyModifiedOn: sql<Date>`${copy.modifiedOn}::timestamptz`,
        partsRule: PARTS_RULE_VERSION,
      };
      await tx
        .insert(kbSearchDocuments)
        .values({ kind: 'article', refId: articleId, locale: copy.locale, part: part.part, ...row })
        .onConflictDoUpdate({
          target: [kbSearchDocuments.kind, kbSearchDocuments.refId, kbSearchDocuments.locale, kbSearchDocuments.part],
          set: {
            ...row,
            // Вектор прежнего текста не подходит новому: строка ждёт нового вектора, полнотекстовый поиск работает сразу.
            embedding: sql`case when ${kbSearchDocuments.title} = excluded.title and ${kbSearchDocuments.bodyText} = excluded.body_text then ${kbSearchDocuments.embedding} end`,
          },
          // План HDK2, М28: строка без изменений не переписывается: новая версия строки не нужна таблице и индексу HNSW.
          setWhere: sql`(${kbSearchDocuments.publishedId}, ${kbSearchDocuments.moduleId}, ${kbSearchDocuments.articleType}, ${kbSearchDocuments.audience}, ${kbSearchDocuments.title},
            ${kbSearchDocuments.bodyText}, ${kbSearchDocuments.spaceId}, ${kbSearchDocuments.heading}, ${kbSearchDocuments.blockIds}, ${kbSearchDocuments.sourceHash},
            ${kbSearchDocuments.copyModifiedOn}, ${kbSearchDocuments.partsRule})
            is distinct from (excluded.published_id, excluded.module_id, excluded.article_type, excluded.audience, excluded.title,
            excluded.body_text, excluded.space_id, excluded.heading, excluded.block_ids, excluded.source_hash,
            excluded.copy_modified_on, excluded.parts_rule)`,
        });
    }
  }
  const pending =
    copies.length === 0
      ? []
      : await tx
          .select({ searchDocumentId: kbSearchDocuments.searchDocumentId, title: kbSearchDocuments.title, bodyText: kbSearchDocuments.bodyText })
          .from(kbSearchDocuments)
          .where(and(ofArticle, isNull(kbSearchDocuments.embedding)))
          .orderBy(asc(kbSearchDocuments.locale), asc(kbSearchDocuments.part));
  return { indexed: copies.length, removed: removed.length + removedParts, pending };
}

/** Записывает вектор, только если текст строки не изменился, пока вектор считался. */
export async function writeEmbeddingTx(tx: Tx, row: PendingEmbedding, vector: readonly number[]): Promise<boolean> {
  const updated = await tx
    .update(kbSearchDocuments)
    .set({ embedding: [...vector] })
    .where(and(eq(kbSearchDocuments.searchDocumentId, row.searchDocumentId), eq(kbSearchDocuments.title, row.title), eq(kbSearchDocuments.bodyText, row.bodyText)))
    .returning({ id: kbSearchDocuments.searchDocumentId });
  return updated.length > 0;
}

/** Сколько копий сверка читает за один запрос: документ копии до 200 КБ, страница держит память в пределах. */
const RECONCILE_PAGE = 200;

/**
 * Страница ночной сверки kb.reconcile (страница своей транзакцией, план HDK2, М29): статьи, индекс которых расходится с
 * копиями для читателей. Расхождение: у копии нет строк, части идут с пропуском, часть без вектора, другой заголовок,
 * копия, модуль статьи, вид или аудитория, отпечаток разбиения source_hash не равен посчитанному заново (веха K4,
 * задача 1). Документ копии читается, только если копия менялась после построения строк или строки построены по
 * другому правилу деления (PARTS_RULE_VERSION): тогда отпечаток считает код, как раньше. next: ключ следующей страницы.
 */
export async function outOfSyncPageTx(tx: Tx, after: string | null): Promise<{ ids: string[]; next: string | null }> {
  const page = await tx.execute<OutOfSyncRow>(sql`
    select p.published_id, p.article_id, d.parts, d.max_part, d.hashes,
           coalesce(d.same, false) as same, coalesce(d.fresh, false) as fresh
      from ${kbPublished} p
      join ${kbArticles} a on a.article_id = p.article_id
      left join lateral (
        select count(*)::int as parts, max(x.part) as max_part, array_agg(distinct coalesce(x.source_hash, '')) as hashes,
               bool_and(x.embedding is not null and x.title = p.title and x.published_id = p.published_id
                        and x.module_id is not distinct from a.module_id and x.article_type = p.type and x.audience = p.audience) as same,
               bool_and(x.copy_modified_on >= p.modified_on and x.parts_rule = ${PARTS_RULE_VERSION}) as fresh
          from ${kbSearchDocuments} x
         where x.kind = 'article' and x.ref_id = p.article_id and x.locale = p.locale
      ) d on true
     where ${after}::uuid is null or p.published_id > ${after}::uuid
     order by p.published_id
     limit ${RECONCILE_PAGE}`);
  const out = new Set<string>();
  const check: OutOfSyncRow[] = [];
  for (const row of page.rows) {
    const whole = row.same && row.parts !== null && Number(row.parts) === Number(row.max_part) + 1 && row.hashes?.length === 1;
    if (!whole) out.add(row.article_id);
    else if (!row.fresh) check.push(row);
  }
  const unread = check.filter((row) => !out.has(row.article_id));
  if (unread.length > 0) {
    const copies = await tx
      .select({ publishedId: kbPublished.publishedId, title: kbPublished.title, summary: kbPublished.summary, bodyText: kbPublished.bodyText, doc: kbPublished.doc })
      .from(kbPublished)
      .where(inArray(kbPublished.publishedId, unread.map((row) => row.published_id)));
    const byId = new Map(copies.map((copy) => [copy.publishedId, copy]));
    for (const row of unread) {
      const copy = byId.get(row.published_id);
      if (!copy) continue;
      const parts = copyParts(copy);
      if (Number(row.parts) !== parts.length || row.hashes?.[0] !== partsHash(parts)) out.add(row.article_id);
    }
  }
  return { ids: [...out], next: page.rows.length < RECONCILE_PAGE ? null : page.rows[page.rows.length - 1]!.published_id };
}

type OutOfSyncRow = {
  published_id: string;
  article_id: string;
  parts: number | null;
  max_part: number | null;
  hashes: string[] | null;
  same: boolean;
  fresh: boolean;
};

/** Исходы подсказки хранятся 13 месяцев (план M5, решение 12). */
export function expiredDeflections(now: Date): CleanupTarget {
  return { table: kbDeflectionEvents, id: kbDeflectionEvents.deflectionEventId, where: lt(kbDeflectionEvents.createdOn, sql`${now.toISOString()}::timestamptz - interval '13 months'`) };
}


/** Текст идеи на одном языке для индекса похожих (план M7, решение 23): только заголовок и описание. */
export type IdeaIndexText = { locale: Locale; title: string; body: string };

/**
 * Приводит строки индекса идеи к её текстам (план M7, решение 23): строка на язык, аудитория clients, без названия
 * организации и автора; лишние языки удаляются, пустой список снимает идею из индекса. Пишет задание ideas.index
 * (система) только для опубликованной идеи; что опубликовано, решает модуль hdi. Возвращает строки без вектора.
 */
export async function syncIdeaIndexTx(tx: Tx, ideaId: string, moduleId: string | null, texts: readonly IdeaIndexText[]): Promise<{ indexed: number; removed: number; pending: PendingEmbedding[] }> {
  const ofIdea = and(eq(kbSearchDocuments.kind, 'idea'), eq(kbSearchDocuments.refId, ideaId));
  const removed = await tx
    .delete(kbSearchDocuments)
    .where(texts.length === 0 ? ofIdea : and(ofIdea, notInArray(kbSearchDocuments.locale, texts.map((t) => t.locale))))
    .returning({ id: kbSearchDocuments.searchDocumentId });
  for (const text of texts) {
    const row = { moduleId, audience: 'clients' as const, title: text.title, bodyText: text.body };
    await tx
      .insert(kbSearchDocuments)
      .values({ kind: 'idea', refId: ideaId, locale: text.locale, ...row })
      .onConflictDoUpdate({
        target: [kbSearchDocuments.kind, kbSearchDocuments.refId, kbSearchDocuments.locale, kbSearchDocuments.part],
        set: {
          ...row,
          embedding: sql`case when ${kbSearchDocuments.title} = excluded.title and ${kbSearchDocuments.bodyText} = excluded.body_text then ${kbSearchDocuments.embedding} end`,
        },
      });
  }
  const pending =
    texts.length === 0
      ? []
      : await tx
          .select({ searchDocumentId: kbSearchDocuments.searchDocumentId, title: kbSearchDocuments.title, bodyText: kbSearchDocuments.bodyText })
          .from(kbSearchDocuments)
          .where(and(ofIdea, isNull(kbSearchDocuments.embedding)));
  return { indexed: texts.length, removed: removed.length, pending };
}

/** Снимает идею из индекса в транзакции вызывающего: отклонение и объединение модератором (политика 0079). */
export async function removeIdeaIndexTx(tx: Tx, ideaId: string): Promise<number> {
  const removed = await tx
    .delete(kbSearchDocuments)
    .where(and(eq(kbSearchDocuments.kind, 'idea'), eq(kbSearchDocuments.refId, ideaId)))
    .returning({ id: kbSearchDocuments.searchDocumentId });
  return removed.length;
}
