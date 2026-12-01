import 'server-only';
import { and, asc, eq, gte, isNull, lt, notInArray, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import { safeParseSolutionDoc } from '../doc-schema';
import type { KbPart } from '../kb-search-types';
import { partsHash, splitParts } from '../parts';
import type { ArticleType, KbAudience } from '../pref';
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
 * Статьи, индекс которых расходится с копиями для читателей (ночная сверка kb.reconcile). Расхождение: у копии нет
 * строк, число частей другое, часть без вектора, другой заголовок, копия, модуль статьи, вид или аудитория, отпечаток
 * разбиения source_hash не равен посчитанному заново (веха K4, задача 1). Отпечаток считает код, а не база: так
 * сверка находит и статьи, которые после смены правила деления делятся иначе. Копии читаются страницами по ключу.
 */
export async function articlesOutOfSyncTx(tx: Tx, limit: number): Promise<string[]> {
  const out = new Set<string>();
  let after: string | null = null;
  while (out.size < limit) {
    const page: { rows: OutOfSyncRow[] } = await tx.execute<OutOfSyncRow>(sql`
      select p.published_id, p.article_id, p.title, p.summary, p.body_text, p.doc,
             d.parts, d.max_part, d.hashes,
             coalesce(d.same, false) as same
        from ${kbPublished} p
        join ${kbArticles} a on a.article_id = p.article_id
        left join lateral (
          select count(*)::int as parts, max(x.part) as max_part, array_agg(distinct coalesce(x.source_hash, '')) as hashes,
                 bool_and(x.embedding is not null and x.title = p.title and x.published_id = p.published_id
                          and x.module_id is not distinct from a.module_id and x.article_type = p.type and x.audience = p.audience) as same
            from ${kbSearchDocuments} x
           where x.kind = 'article' and x.ref_id = p.article_id and x.locale = p.locale
        ) d on true
       where ${after}::uuid is null or p.published_id > ${after}::uuid
       order by p.published_id
       limit ${RECONCILE_PAGE}`);
    if (page.rows.length === 0) break;
    after = page.rows[page.rows.length - 1]!.published_id;
    for (const row of page.rows) {
      if (out.has(row.article_id)) continue;
      const parts = copyParts({ title: row.title, summary: row.summary, bodyText: row.body_text, doc: row.doc });
      const synced = row.same && Number(row.parts) === parts.length && Number(row.max_part) === parts.length - 1 && row.hashes?.length === 1 && row.hashes[0] === partsHash(parts);
      if (!synced) out.add(row.article_id);
      if (out.size >= limit) break;
    }
  }
  return [...out];
}

type OutOfSyncRow = {
  published_id: string;
  article_id: string;
  title: string;
  summary: string;
  body_text: string;
  doc: unknown;
  parts: number | null;
  max_part: number | null;
  hashes: string[] | null;
  same: boolean;
};

/** Исходы подсказки хранятся 13 месяцев (план M5, решение 12). */
export async function cleanupDeflectionsTx(tx: Tx, now: Date): Promise<number> {
  const removed = await tx
    .delete(kbDeflectionEvents)
    .where(lt(kbDeflectionEvents.createdOn, sql`${now.toISOString()}::timestamptz - interval '13 months'`))
    .returning({ id: kbDeflectionEvents.deflectionEventId });
  return removed.length;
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
