import 'server-only';
import { asc, gt, inArray, sql } from 'drizzle-orm';
import type { SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { type CurationItem, foldText, localeField, type SearchDocument, TEXT_LIMITS } from '@/modules/hdc/api';
import { copyParts } from '../core/search-index';
import { kbPublished } from '../schema';

// Модуль hdk, слой api: документы статей для индекса поиска (план W6, решение 1; веха K4, задача 2, решение 4).
// Единственный источник текста это hdk_published (правило CLAUDE.md "текст статьи клиенту только из kb_published"):
// черновики, версии и переводы на проверке в индекс не попадают. Документ на статью, язык и часть (parts.ts), те же
// части, что у строк hdk_search_documents. Аудитория, пространство и вид в каждом документе: ключ клиента с областью
// отбирает public и clients, ключ посетителя public, ключ сотрудника его пространства. Архив удаляет копии, и
// документы уходят из индекса; сокращённая статья теряет документы лишних частей (applyEntities, ownerField).

/**
 * Идентификатор документа части. Часть 0: <статья>_<язык>, как у документа этапа 1 (правила курирования и прежние
 * документы остаются действительными); дальше <статья>_<язык>_<часть>.
 */
export function solutionDocId(articleId: string, locale: string, part: number): string {
  return part === 0 ? `${articleId}_${locale}` : `${articleId}_${locale}_${part}`;
}

export async function buildSolutionDocs(system: SystemActor, articleIds: readonly string[]): Promise<Map<string, SearchDocument[]>> {
  const out = new Map<string, SearchDocument[]>(articleIds.map((id) => [id, []]));
  if (articleIds.length === 0) return out;
  const rows = await withActor(system, (tx) =>
    tx
      .select({
        articleId: kbPublished.articleId,
        locale: kbPublished.locale,
        audience: kbPublished.audience,
        type: kbPublished.type,
        spaceId: kbPublished.spaceId,
        moduleIds: kbPublished.moduleIds,
        title: kbPublished.title,
        summary: kbPublished.summary,
        bodyText: kbPublished.bodyText,
        doc: kbPublished.doc,
        version: sql<string>`(extract(epoch from ${kbPublished.modifiedOn}) * 1000000)::bigint::text`,
      })
      .from(kbPublished)
      .where(inArray(kbPublished.articleId, [...articleIds])),
  );
  for (const row of rows)
    for (const part of copyParts(row)) {
      const body = part.text.slice(0, TEXT_LIMITS.solutionBody);
      out.get(row.articleId)?.push({
        id: solutionDocId(row.articleId, row.locale, part.part),
        article_id: row.articleId,
        locale: row.locale,
        audience: row.audience,
        space_id: row.spaceId,
        part: part.part,
        article_type: row.type,
        ...(row.moduleIds.length > 0 ? { module_ids: row.moduleIds } : {}),
        [localeField('title', row.locale)]: row.title,
        [localeField('body', row.locale)]: body,
        title_fold: foldText(row.title),
        body_fold: foldText(body),
        version: Number(row.version),
      });
    }
  return out;
}

export async function pageSolutionIds(system: SystemActor, after: string | null, limit: number): Promise<string[]> {
  const rows = await withActor(system, (tx) =>
    tx
      .selectDistinct({ id: kbPublished.articleId })
      .from(kbPublished)
      .where(after ? gt(kbPublished.articleId, after) : undefined)
      .orderBy(asc(kbPublished.articleId))
      .limit(limit),
  );
  return rows.map((r) => r.id);
}

/**
 * Правила курирования администратора (решение 0070, пункт 4) в документы: по номеру решения берётся опубликованная
 * копия на языке оригинала, документ её части 0. Нет копии (черновик, архив): правило не уходит. Внутреннее решение уходит, но клиенту
 * его не отдаёт ключ с областью (filter_curated_hits: true).
 */
export async function resolveCurations(system: SystemActor, rules: readonly { id: string; query: string; match: 'exact' | 'contains'; articleNumber: number; position: number }[]): Promise<CurationItem[]> {
  if (rules.length === 0) return [];
  const rows = await withActor(system, (tx) =>
    tx
      .select({ number: kbPublished.articleNumber, articleId: kbPublished.articleId, locale: kbPublished.locale, original: kbPublished.originalLocale })
      .from(kbPublished)
      .where(inArray(kbPublished.articleNumber, rules.map((r) => r.articleNumber))),
  );
  const docOf = new Map<number, string>();
  for (const row of rows) if (row.locale === row.original || !docOf.has(row.number)) docOf.set(row.number, solutionDocId(row.articleId, row.locale, 0));
  return rules.flatMap((rule) => {
    const doc = docOf.get(rule.articleNumber);
    return doc ? [{ id: rule.id, query: rule.query, match: rule.match, includes: [{ id: doc, position: rule.position }] }] : [];
  });
}
