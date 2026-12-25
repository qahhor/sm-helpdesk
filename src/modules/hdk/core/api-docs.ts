import 'server-only';
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import { writeAudit } from '@/modules/hdc/api';
import type { Difference } from '../api-diff';
import type { SolutionDoc } from '../doc-schema';
import { KB_LEVEL_MAX, KB_LEVELS } from '../pref';
import { type ApiSpecStatus, kbApiMethods, kbApiSpecs, kbArticles, kbReviewComments, kbReviews } from '../schema';
import type { JsonObject } from '../transfer/openapi';
import { type ApiPage, apiPages, CHANGES_KEY, changesPage, operationKey, OVERVIEW_KEY } from '../transfer/api-pages';
import { addCommentTx, decideTx, rejectTx, submitTx } from './approval';
import { createDraftTx } from './articles';
import { type ArticleRow, articleByNumberTx, insertDraftTx } from './editor';
import { notifyFlowTx } from './flow-notify';
import { archiveTx, publishTx, type Review } from './publish';
import { insertSectionTx, lockSectionNamesTx, saveSectionTextsTx, sectionsTx, type SpaceRow } from './spaces';

// Модуль hdk, слой core: база вида "Документация API" (план HDK3, часть В; миграция 0616). Спецификация хранится
// версиями, метод это обычная статья. Одно действие над версией проходит те же шаги согласования и публикации, что и
// статья, по каждому изменённому методу в одной транзакции: либо вся версия, либо ничего. Своих правил публикации,
// прав и копий здесь нет.

export type ApiSpecRow = { specId: string; locale: Locale; title: string; version: string; fileName: string; fingerprint: string; operationCount: number; changes: Difference[]; status: ApiSpecStatus; publishedOn: Date | null; createdOn: Date };
const specColumns = {
  specId: kbApiSpecs.specId, locale: kbApiSpecs.locale, title: kbApiSpecs.title, version: kbApiSpecs.version, fileName: kbApiSpecs.fileName, fingerprint: kbApiSpecs.fingerprint,
  operationCount: kbApiSpecs.operationCount, changes: kbApiSpecs.changes, status: kbApiSpecs.status, publishedOn: kbApiSpecs.publishedOn, createdOn: kbApiSpecs.createdOn,
};

/** Версии базы: готовящаяся, действующая, затем прежние от новой к старой. */
export async function apiSpecsTx(tx: Tx, spaceId: string): Promise<ApiSpecRow[]> {
  return tx.select(specColumns).from(kbApiSpecs).where(eq(kbApiSpecs.spaceId, spaceId))
    .orderBy(sql`case ${kbApiSpecs.status} when 'draft' then 0 when 'published' then 1 else 2 end`, desc(kbApiSpecs.publishedOn));
}

/** Код базы документации, если статья собрана из спецификации; обычная статья: null. */
export async function apiBaseOfArticleTx(tx: Tx, number: number): Promise<string | null> {
  const rows = await tx.execute<{ code: string }>(sql`select s.code from hdk_api_methods m join hdk_articles a using (article_id) join hdk_spaces s on s.space_id = m.space_id where a.number = ${number}`);
  return rows.rows[0]?.code ?? null;
}

export async function apiSourceTx(tx: Tx, specId: string): Promise<JsonObject | null> {
  const [row] = await tx.select({ source: kbApiSpecs.source }).from(kbApiSpecs).where(eq(kbApiSpecs.specId, specId)).limit(1);
  return row?.source ?? null;
}

/** Очередь действий над версией базы до конца транзакции: две вкладки не готовят и не публикуют её одновременно. */
export async function lockApiDocsTx(tx: Tx, spaceId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`hdk.api_docs:${spaceId}`}))`);
}

export async function saveApiDraftTx(tx: Tx, spaceId: string, draftId: string | null, values: Omit<typeof kbApiSpecs.$inferInsert, 'spaceId'>): Promise<string> {
  if (draftId) {
    await tx.update(kbApiSpecs).set(values).where(eq(kbApiSpecs.specId, draftId));
    return draftId;
  }
  const [row] = await tx.insert(kbApiSpecs).values({ ...values, spaceId }).returning({ specId: kbApiSpecs.specId });
  return row!.specId;
}

export type WorkingVersion = { versionId: string; revision: string; state: 'draft' | 'in_review' | 'approved'; title: string; summary: string; doc: SolutionDoc; openComments: number };
export type ApiMethodRow = {
  articleId: string; number: number; status: string; key: string; operation: string | null;
  published: { title: string; summary: string; doc: SolutionDoc } | null;
  working: WorkingVersion | null;
};

/** Статьи методов базы: опубликованный текст и рабочая версия языка оригинала. */
export async function apiMethodsTx(tx: Tx, spaceId: string): Promise<ApiMethodRow[]> {
  const rows = await tx.execute<{ article_id: string; number: string; status: string; key: string; operation: string | null; published: ApiMethodRow['published']; working: (Omit<WorkingVersion, 'openComments'> & { openComments: string | number }) | null }>(sql`
    select a.article_id, a.number, a.status, m.operation_key as key, m.operation,
           (select jsonb_build_object('title', v.title, 'summary', v.summary, 'doc', v.doc) from hdk_article_versions v
             where v.article_id = a.article_id and v.locale = a.original_locale and v.state = 'published') as published,
           (select jsonb_build_object('versionId', v.version_id, 'revision', v.modified_on::text, 'state', v.state, 'title', v.title, 'summary', v.summary, 'doc', v.doc,
                                      'openComments', app.kb_open_comments(v.version_id)) from hdk_article_versions v
             where v.article_id = a.article_id and v.locale = a.original_locale and v.state in ('draft', 'in_review', 'approved')) as working
      from hdk_api_methods m join hdk_articles a using (article_id)
     where m.space_id = ${spaceId}::uuid
     order by a.number`);
  return rows.rows.map((row) => ({
    articleId: row.article_id, number: Number(row.number), status: row.status, key: row.key, operation: row.operation, published: row.published,
    working: row.working ? { ...row.working, openComments: Number(row.working.openComments) } : null,
  }));
}

/** Запись с ключами по порядку: jsonb порядок ключей не хранит. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(',')}}`;
}
type Text = { title: string; summary: string; doc: SolutionDoc };
const sameText = (a: Text, b: Text) => a.title === b.title && a.summary === b.summary && canonical(a.doc) === canonical(b.doc);

/**
 * Страницы версии: обзор, методы файла и "Что изменилось" по этой и прежним версиям. draft: у готовящейся версии даты
 * публикации ещё нет.
 */
export function pagesOf(source: JsonObject, locale: Locale, specs: readonly ApiSpecRow[], draft: Pick<ApiSpecRow, 'version' | 'changes'>): ApiPage[] {
  const history = specs.filter((spec) => spec.status !== 'draft').map(({ version, publishedOn, changes }) => ({ version, publishedOn, changes }));
  const changes = changesPage([{ version: draft.version, publishedOn: null, changes: draft.changes }, ...history], locale);
  return [...apiPages(source, locale), ...(changes ? [changes] : [])];
}

/** Статья страницы: по ключу, а у переименованного пути (тот же operationId) по прежнему ключу. */
export function matchMethods(pages: readonly ApiPage[], methods: readonly ApiMethodRow[], changes: readonly Difference[]): Map<string, ApiMethodRow> {
  const byKey = new Map(methods.map((method) => [method.key, method]));
  const renamed = new Map(changes.filter((change) => change.oldKey && operationKey(change.oldKey) !== operationKey(change.key)).map((change) => [operationKey(change.key), operationKey(change.oldKey!)]));
  const taken = new Set<string>();
  const out = new Map<string, ApiMethodRow>();
  for (const page of pages) {
    const method = byKey.get(renamed.get(page.key) ?? page.key) ?? byKey.get(page.key);
    if (!method || taken.has(method.key)) continue;
    taken.add(method.key);
    out.set(page.key, method);
  }
  return out;
}

/** Разделы базы по группам файла: недостающие заводятся, прежние не меняются. */
async function sectionsForTx(tx: Tx, spaceId: string, pages: readonly ApiPage[], locale: Locale): Promise<Map<string, string>> {
  await lockSectionNamesTx(tx, spaceId);
  const wanted = [...new Set(pages.flatMap((page) => (page.section ? [page.section.trim().slice(0, 120).trim()] : [])))];
  const known = new Map<string, string>();
  for (const section of await sectionsTx(tx, spaceId)) if (section.parentId === null) for (const name of Object.values(section.names)) if (!known.has(name.toLowerCase())) known.set(name.toLowerCase(), section.sectionId);
  const out = new Map<string, string>();
  for (const name of wanted) {
    let sectionId = known.get(name.toLowerCase());
    if (!sectionId) {
      ({ sectionId } = await insertSectionTx(tx, { spaceId, parentId: null, moduleId: null }));
      // Русское название обязательно у раздела: у файла на другом языке оно совпадает с названием группы.
      await saveSectionTextsTx(tx, sectionId, { ru: name, ...(locale === 'ru' ? {} : { [locale]: name }) });
      known.set(name.toLowerCase(), sectionId);
    }
    out.set(name, sectionId);
  }
  return out;
}
const sectionOf = (page: ApiPage, sections: ReadonlyMap<string, string>) => (page.section ? sections.get(page.section.trim().slice(0, 120).trim()) ?? null : null);

async function articleTx(tx: Tx, number: number): Promise<ArticleRow> {
  const article = await articleByNumberTx(tx, number, { lock: true });
  if (!article) throw new Error('статья метода не найдена');
  return article;
}

/** Рабочая версия уходит в отклонённые и остаётся в истории: ручная правка статьи метода не теряется молча. */
async function dropWorkingTx(tx: Tx, article: ArticleRow, versionId: string): Promise<void> {
  await rejectTx(tx, article, { locale: article.originalLocale, versionId, level: KB_LEVEL_MAX });
}

/** Черновики готовящейся версии: новый у новой и изменённой страницы, без изменений статья не трогается. */
export async function prepareDraftsTx(tx: Tx, space: SpaceRow, input: { pages: readonly ApiPage[]; locale: Locale; changes: readonly Difference[]; userId: string }): Promise<void> {
  const methods = await apiMethodsTx(tx, space.spaceId);
  const matched = matchMethods(input.pages, methods, input.changes);
  const sections = await sectionsForTx(tx, space.spaceId, input.pages, input.locale);
  for (const page of input.pages) {
    const method = matched.get(page.key);
    if (!method) {
      const draft = await createDraftTx(tx, {
        locale: input.locale, title: page.title, summary: page.summary, doc: page.doc, type: 'faq', moduleId: null, ownerId: input.userId,
        audience: space.maxAudience === 'internal' ? 'internal' : 'clients', spaceId: space.spaceId, sectionId: sectionOf(page, sections),
      });
      await tx.insert(kbApiMethods).values({ spaceId: space.spaceId, articleId: draft.articleId, operationKey: page.key, operation: page.operation });
      continue;
    }
    if (method.working && method.working.openComments === 0 && sameText(method.working, page)) continue;
    const article = await articleTx(tx, method.number);
    if (method.working) await dropWorkingTx(tx, article, method.working.versionId);
    if (method.published && article.status === 'active' && sameText(method.published, page)) continue;
    await insertDraftTx(tx, method.articleId, article.originalLocale, { title: page.title, summary: page.summary, doc: page.doc, isMachine: false });
  }
  // Порядок файла: места статей в разделе меняет управляющий, публикующему это право не нужно.
  const places = new Map<string | null, number>();
  const current = new Map((await apiMethodsTx(tx, space.spaceId)).map((method) => [method.key, method.articleId]));
  for (const page of input.pages) {
    const sectionId = sectionOf(page, sections);
    const position = places.get(sectionId) ?? 0;
    places.set(sectionId, position + 1);
    const articleId = matched.get(page.key)?.articleId ?? current.get(page.key)!;
    await tx.update(kbArticles).set({ sectionPosition: position }).where(and(eq(kbArticles.articleId, articleId), ne(kbArticles.sectionPosition, position)));
  }
  // Страницы, которых в новом файле нет: их прежние черновики не публикуются.
  const used = new Set([...matched.values()].map((method) => method.key));
  for (const method of methods) if (!used.has(method.key) && method.working) await dropWorkingTx(tx, await articleTx(tx, method.number), method.working.versionId);
}

/** Отказ одной статьи останавливает всё действие: транзакция откатывается, страница называет метод и причину. */
export class ApiDocsRefusal extends Error {
  constructor(readonly number: number, readonly title: string, readonly reason: string, readonly review: Review | null = null) {
    super(`api docs: ${reason}`);
    this.name = 'ApiDocsRefusal';
  }
}

export async function submitDraftsTx(tx: Tx, spaceId: string, input: { reviewerId: string; userId: string; allowedDomains: readonly string[] }): Promise<number> {
  const drafts = (await apiMethodsTx(tx, spaceId)).filter((method) => method.working?.state === 'draft');
  let first: ArticleRow | null = null;
  for (const { number, working } of drafts) {
    const article = await articleTx(tx, number);
    first ??= article;
    const outcome = await submitTx(tx, article, { locale: article.originalLocale, versionId: working!.versionId, revision: working!.revision, reviewerId: input.reviewerId, userId: input.userId, allowedDomains: input.allowedDomains, silent: true });
    if (outcome.status !== 'in_review') throw new ApiDocsRefusal(number, working!.title, outcome.status, outcome.status === 'not_ready' ? outcome : null);
  }
  // Одно уведомление на всю версию: страница проверки первой статьи ведёт на страницу документации.
  if (first) await notifyFlowTx(tx, { kind: 'kb_review_requested', to: [input.reviewerId], actorId: input.userId, article: first, title: drafts[0]!.working!.title, locale: first.originalLocale });
  return drafts.length;
}

/** Запросы проверки методов базы, которые ждут решения сотрудника. */
export async function myReviewsTx(tx: Tx, spaceId: string, userId: string): Promise<{ reviewId: string; articleId: string; versionId: string; step: number }[]> {
  return tx.select({ reviewId: kbReviews.reviewId, articleId: kbReviews.articleId, versionId: kbReviews.versionId, step: kbReviews.step })
    .from(kbReviews).innerJoin(kbApiMethods, eq(kbApiMethods.articleId, kbReviews.articleId))
    .where(and(eq(kbApiMethods.spaceId, spaceId), eq(kbReviews.reviewerId, userId), eq(kbReviews.state, 'requested'), eq(kbReviews.kind, 'step')))
    .orderBy(kbReviews.createdOn, kbReviews.reviewId);
}

/** Тексты открытых замечаний к методам без повторов: замечание к версии API пишется к каждому её методу. */
export async function openNotesTx(tx: Tx, versionIds: readonly string[]): Promise<string[]> {
  if (versionIds.length === 0) return [];
  const rows = await tx.selectDistinct({ body: kbReviewComments.body }).from(kbReviewComments)
    .where(and(inArray(kbReviewComments.versionId, [...versionIds]), sql`${kbReviewComments.parentId} is null and ${kbReviewComments.resolvedOn} is null`)).limit(20);
  return rows.map((row) => row.body);
}

export async function decideAllTx(tx: Tx, spaceId: string, input: { decision: 'approve' | 'return'; nextReviewerId?: string; customerDataChecked?: boolean; note?: string; userId: string }) {
  const reviews = await myReviewsTx(tx, spaceId, input.userId);
  const methods = new Map((await apiMethodsTx(tx, spaceId)).map((method) => [method.articleId, method]));
  let last: { article: ArticleRow; state: string; title: string; authors: (string | null)[] } | null = null;
  for (const review of reviews) {
    const method = methods.get(review.articleId)!;
    const title = method.working?.title ?? '';
    const article = await articleTx(tx, method.number);
    if (input.decision === 'return' && input.note) {
      const blockId = method.working?.doc.blocks[0]?.attrs.id;
      if (blockId) await addCommentTx(tx, article, { versionId: review.versionId, blockId, body: input.note });
    }
    const outcome = await decideTx(tx, { reviewId: review.reviewId, decision: input.decision, ...(input.nextReviewerId ? { nextReviewerId: input.nextReviewerId } : {}), ...(input.customerDataChecked !== undefined ? { customerDataChecked: input.customerDataChecked } : {}), userId: input.userId, silent: true });
    if (outcome.status === 'invalid') return outcome;
    if (outcome.status !== 'decided') throw new ApiDocsRefusal(method.number, title, outcome.status);
    last = { article, state: outcome.state, title, authors: [article.ownerId] };
  }
  if (last) {
    const kind = last.state === 'draft' ? 'kb_review_returned' : last.state === 'approved' ? 'kb_review_approved' : 'kb_review_requested';
    await notifyFlowTx(tx, { kind, to: kind === 'kb_review_requested' ? [input.nextReviewerId ?? null] : last.authors, actorId: input.userId, article: last.article, title: last.title, locale: last.article.originalLocale });
  }
  return { status: 'decided' as const, count: reviews.length };
}

/**
 * Публикация версии: каждый готовый метод прежней публикацией статьи, метод без строки в файле уходит в архив с заменой
 * на обзор, разделы берутся из файла, прежняя версия спецификации становится заменённой.
 */
export async function publishVersionTx(tx: Tx, space: SpaceRow, input: { draft: ApiSpecRow; source: JsonObject; specs: readonly ApiSpecRow[]; confirmFindings: boolean; allowedDomains: readonly string[] }): Promise<{ articleIds: string[]; archived: number }> {
  const pages = pagesOf(input.source, input.draft.locale, input.specs, input.draft);
  const matched = matchMethods(pages, await apiMethodsTx(tx, space.spaceId), input.draft.changes);
  const sections = await sectionsForTx(tx, space.spaceId, pages, input.draft.locale);
  const articleIds: string[] = [];
  for (const page of pages) {
    const method = matched.get(page.key);
    if (!method) throw new ApiDocsRefusal(0, page.title, 'conflict');
    if (method.key !== page.key || method.operation !== page.operation) await tx.update(kbApiMethods).set({ operationKey: page.key, operation: page.operation }).where(eq(kbApiMethods.articleId, method.articleId));
    const sectionId = sectionOf(page, sections);
    await tx.update(kbArticles).set({ sectionId }).where(and(eq(kbArticles.articleId, method.articleId), sql`${kbArticles.sectionId} is distinct from ${sectionId}::uuid`));
    if (!method.working) continue;
    if (!sameText(method.working, page)) throw new ApiDocsRefusal(method.number, method.working.title, 'conflict');
    const article = await articleTx(tx, method.number);
    const outcome = await publishTx(tx, article, {
      locale: article.originalLocale, versionId: method.working.versionId, revision: method.working.revision, confirmFindings: input.confirmFindings, allowedDomains: input.allowedDomains,
      makePublic: space.maxAudience === 'public' && article.audience !== 'public',
    });
    if (outcome.status !== 'published') throw new ApiDocsRefusal(method.number, method.working.title, outcome.status === 'not_allowed' ? outcome.reason : outcome.status, outcome.status === 'not_ready' ? outcome : null);
    articleIds.push(method.articleId);
  }
  const used = new Set([...matched.values()].map((method) => method.articleId));
  const overview = matched.get(OVERVIEW_KEY)!;
  let archived = 0;
  for (const method of await apiMethodsTx(tx, space.spaceId)) {
    if (used.has(method.articleId) || method.key === CHANGES_KEY || method.status === 'archived') continue;
    await archiveTx(tx, await articleTx(tx, method.number));
    await tx.update(kbArticles).set({ replacedById: overview.articleId }).where(eq(kbArticles.articleId, method.articleId));
    archived++;
  }
  await tx.update(kbApiSpecs).set({ status: 'superseded' }).where(and(eq(kbApiSpecs.spaceId, space.spaceId), eq(kbApiSpecs.status, 'published'), ne(kbApiSpecs.specId, input.draft.specId)));
  await tx.update(kbApiSpecs).set({ status: 'published', publishedOn: sql`now()` }).where(eq(kbApiSpecs.specId, input.draft.specId));
  await writeAudit(tx, { action: 'kb.api_spec_published', objectType: 'kb_space', objectId: space.spaceId, diff: { code: space.code, version: input.draft.version, methods: input.draft.operationCount, updated: articleIds.length, archived } });
  return { articleIds, archived };
}

/** Уровень, с которого видна страница документации: рецензент решает, управляющий загружает и публикует. */
export const API_DOCS_LEVEL = KB_LEVELS.reviewer;
