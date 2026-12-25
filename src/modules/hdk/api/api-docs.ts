import 'server-only';
import { sql } from 'drizzle-orm';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import { withActor } from '@/db/with-actor';
import { LOCALES, type Locale } from '@/i18n/locales';
import { enqueue, type StaffContext, writeAudit } from '@/modules/hdc/api';
import { listStaffDirectory, type StaffMember } from '@/modules/hdu/api';
import { buildProfiles, compareContracts, type Difference } from '../api-diff';
import { apiBaseOfArticleTx, ApiDocsRefusal, API_DOCS_LEVEL, apiMethodsTx, type ApiSpecRow, apiSourceTx, apiSpecsTx, decideAllTx, lockApiDocsTx, matchMethods, myReviewsTx, openNotesTx, pagesOf, prepareDraftsTx, publishVersionTx, saveApiDraftTx, submitDraftsTx } from '../core/api-docs';
import { allowedReviewersTx, policyTx } from '../core/approval';
import { articleByNumberTx } from '../core/editor';
import { requireLevel } from '../core/levels';
import { levelTx, type Names, spaceByCodeTx, type SpaceRow, spaceTextsTx } from '../core/spaces';
import { HdkError, type HdkErrorReason, mapDbError, parseOrThrow } from '../error';
import { KB_LEVEL_MAX, KB_LEVELS, SPACE_CODE_PATTERN, TITLE_MAX } from '../pref';
import { catalog, digest } from '../review-policy';
import { type ApiPage, changeText, operationKey, readerChanges, storedSpec } from '../transfer/api-pages';
import { TransferError } from '../transfer/errors';
import { clean, isObject, type JsonObject, OPENAPI_OPERATIONS_MAX, OPENAPI_SOURCE_MAX, openApiReader, readOpenApi, str } from '../transfer/openapi';
import { openApiLabels } from '../transfer/openapi-labels';
import { readAllowedDomains } from './publish';
import { canEditReleases, getReleaseDraft, saveReleaseDraft } from './release-editor';

// Модуль hdk, слой api: база вида "Документация API" (план HDK3, часть В). Загружает и отправляет на проверку
// управляющий базой (уровень 5), решает назначенный рецензент (3), публикует публикующий (4), и не тот, кто загрузил. Каждое действие одно на всю версию
// спецификации и внутри проходит прежние шаги по каждому изменённому методу; права проверяют и код, и политики базы.
// Файл разбирается без сети: внешние ссылки не загружаются (правила решения 0490).

const code = z.string().regex(SPACE_CODE_PATTERN);

async function apiSpaceTx(tx: Tx, spaceCode: string, level: number): Promise<SpaceRow> {
  const space = await spaceByCodeTx(tx, spaceCode);
  if (!space) throw new HdkError('not_found');
  await requireLevel(tx, space.spaceId, level);
  if (space.kind !== 'api') throw new HdkError('invalid_input');
  return space;
}

async function run<T>(ctx: StaffContext, action: (tx: Tx, userId: string) => Promise<T>): Promise<T> {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
  const { userId } = ctx.actor;
  try {
    return await withActor(ctx.actor, (tx) => action(tx, userId));
  } catch (error) {
    if (error instanceof HdkError || error instanceof ApiDocsRefusal) throw error;
    mapDbError(error);
  }
}

const refused = (error: ApiDocsRefusal) => ({
  status: 'refused' as const, number: error.number, title: error.title, reason: error.reason,
  /** Находки проверки текста: публикуются после отметки "Проверено". */
  findings: error.review?.findings.slice(0, 20).map(({ kind, text }) => ({ kind, text })) ?? [],
  needsConfirm: Boolean(error.review?.readiness.ready && error.review.readiness.needsConfirm && error.review.filesNotClean.length === 0),
});
export type ApiDocsRefused = ReturnType<typeof refused>;

export type UploadOutcome = { status: 'ready' } | { status: 'unchanged' } | { status: 'invalid'; reason: 'file' | 'size' | 'operations' | 'duplicate' };

const uploadInput = z.strictObject({ code, locale: z.enum(LOCALES), name: z.string().min(1).max(255), bytes: z.instanceof(Uint8Array) });

/** Разбор файла: спецификация для хранения и число методов, иначе причина отказа. */
function parseSpec(bytes: Uint8Array, name: string, locale: Locale): { spec: JsonObject; count: number } | { status: 'invalid'; reason: 'file' | 'size' | 'operations' | 'duplicate' } {
  const invalid = (reason: 'file' | 'size' | 'operations' | 'duplicate') => ({ status: 'invalid' as const, reason });
  let spec: JsonObject;
  try {
    spec = storedSpec(readOpenApi(bytes, name));
  } catch (error) {
    if (error instanceof TransferError) return invalid(error.code === 'input_size_limit' ? 'size' : 'file');
    throw error;
  }
  // YAML с псевдонимами разворачивается: предел проверяется и у разобранного файла.
  if (Buffer.byteLength(JSON.stringify(spec)) > OPENAPI_SOURCE_MAX) return invalid('size');
  const reader = openApiReader(spec, openApiLabels(locale));
  const operations = [...reader.groups.values()].flat().map((item) => `${item.method.toUpperCase()} ${item.path}`);
  if (operations.length === 0 || operations.some((operation) => !/^[A-Z]+ \//.test(operation) || operation.length > 400)) return invalid('file');
  if (reader.warnings.has('openapi_operation_limit') || operations.length > OPENAPI_OPERATIONS_MAX) return invalid('operations');
  if (new Set(operations.map(operationKey)).size !== operations.length) return invalid('duplicate');
  return { spec, count: operations.length };
}

function contractOf(spec: JsonObject, count: number) {
  const { operations } = catalog(spec, count);
  return { operations, profiles: operations.length > 0 ? buildProfiles(spec, operations) : null };
}

/**
 * Новая версия спецификации: сохраняется черновиком базы (прежний черновик заменяется), сравнивается с действующей, у
 * новых и изменённых методов появляются черновики статей. Читатель ничего не видит до публикации.
 */
export async function uploadApiSpec(ctx: StaffContext, input: unknown): Promise<UploadOutcome> {
  const data = parseOrThrow(uploadInput, input);
  // Права проверяются до разбора файла: чужой файл в 5 МБ не разбирается.
  await run(ctx, (tx) => apiSpaceTx(tx, data.code, KB_LEVEL_MAX));
  const parsed = parseSpec(data.bytes, data.name, data.locale);
  if ('status' in parsed) return parsed;
  const { spec, count } = parsed;
  const info = isObject(spec.info) ? spec.info : {};
  const version = clean(str(info.version), 60) || '1';
  const fingerprint = digest([spec, data.locale]);
  return run(ctx, async (tx, userId) => {
    const space = await apiSpaceTx(tx, data.code, KB_LEVEL_MAX);
    await lockApiDocsTx(tx, space.spaceId);
    const specs = await apiSpecsTx(tx, space.spaceId);
    const published = specs.find((item) => item.status === 'published') ?? null;
    const draft = specs.find((item) => item.status === 'draft') ?? null;
    if ((draft ?? published)?.fingerprint === fingerprint) return { status: 'unchanged' };
    // Язык статей методов задаёт первая версия: у статьи один язык оригинала.
    if (published && published.locale !== data.locale) throw new HdkError('invalid_input');
    let changes: Difference[] = [];
    if (published) {
      const before = (await apiSourceTx(tx, published.specId))!;
      changes = compareContracts(contractOf(before, published.operationCount), contractOf(spec, count));
    }
    await saveApiDraftTx(tx, space.spaceId, draft?.specId ?? null, {
      locale: data.locale, title: clean(str(info.title), TITLE_MAX) || data.code, version, fileName: clean(data.name, 200) || 'openapi', fingerprint, source: spec, operationCount: count, changes,
    });
    await prepareDraftsTx(tx, space, { pages: pagesOf(spec, data.locale, specs, { version, changes }), locale: data.locale, changes, userId });
    await writeAudit(tx, { action: 'kb.api_spec_uploaded', objectType: 'kb_space', objectId: space.spaceId, diff: { code: space.code, version, methods: count, changes: changes.length } });
    return { status: 'ready' };
  });
}

/** Готовые черновики версии одному рецензенту: одно действие и одно уведомление. */
export async function submitApiSpec(ctx: StaffContext, input: unknown): Promise<{ status: 'in_review'; count: number } | ApiDocsRefused> {
  const data = parseOrThrow(z.strictObject({ code, reviewerId: z.uuid() }), input);
  const allowedDomains = await readAllowedDomains();
  try {
    return await run(ctx, async (tx, userId) => {
      const space = await apiSpaceTx(tx, data.code, KB_LEVEL_MAX);
      await lockApiDocsTx(tx, space.spaceId);
      const count = await submitDraftsTx(tx, space.spaceId, { reviewerId: data.reviewerId, userId, allowedDomains });
      if (count === 0) throw new HdkError('conflict');
      return { status: 'in_review', count };
    });
  } catch (error) {
    if (error instanceof ApiDocsRefusal) return refused(error);
    throw error;
  }
}

const decideInput = z.strictObject({ code, decision: z.enum(['approve', 'return']), nextReviewerId: z.uuid().optional(), customerDataChecked: z.boolean().optional(), note: z.string().trim().min(1).max(2000).optional() });

/** Решение рецензента по всей версии: утвердить шаг или вернуть с одним замечанием. */
export async function decideApiSpec(ctx: StaffContext, input: unknown): Promise<{ count: number }> {
  const data = parseOrThrow(decideInput, input);
  if (data.decision === 'return' && !data.note) throw new HdkError('invalid_input', { reason: 'no_open_comments' });
  return run(ctx, async (tx, userId) => {
    const space = await apiSpaceTx(tx, data.code, KB_LEVELS.reviewer);
    await lockApiDocsTx(tx, space.spaceId);
    const outcome = await decideAllTx(tx, space.spaceId, { decision: data.decision, userId, ...(data.nextReviewerId ? { nextReviewerId: data.nextReviewerId } : {}), ...(data.customerDataChecked !== undefined ? { customerDataChecked: data.customerDataChecked } : {}), ...(data.note ? { note: data.note } : {}) });
    if (outcome.status === 'invalid') throw new HdkError('invalid_input', { reason: outcome.reason as HdkErrorReason });
    if (outcome.count === 0) throw new HdkError('conflict');
    return { count: outcome.count };
  }).catch((error: unknown) => {
    if (error instanceof ApiDocsRefusal) throw new HdkError('conflict');
    throw error;
  });
}

/** Публикация всей версии одной транзакцией: либо все методы, либо ничего. */
export async function publishApiSpec(ctx: StaffContext, input: unknown): Promise<{ status: 'published'; methods: number; updated: number; archived: number } | ApiDocsRefused> {
  const data = parseOrThrow(z.strictObject({ code, confirmFindings: z.boolean() }), input);
  const allowedDomains = await readAllowedDomains();
  try {
    const { result, articleIds } = await run(ctx, async (tx) => {
      const space = await apiSpaceTx(tx, data.code, KB_LEVELS.publisher);
      await lockApiDocsTx(tx, space.spaceId);
      const specs = await apiSpecsTx(tx, space.spaceId);
      const draft = specs.find((item) => item.status === 'draft');
      if (!draft) throw new HdkError('conflict');
      const done = await publishVersionTx(tx, space, { draft, source: (await apiSourceTx(tx, draft.specId))!, specs, confirmFindings: data.confirmFindings, allowedDomains });
      return { result: { status: 'published' as const, methods: draft.operationCount, updated: done.articleIds.length, archived: done.archived }, articleIds: done.articleIds };
    });
    for (const articleId of articleIds) await enqueue('kb.index', { articleId });
    return result;
  } catch (error) {
    if (error instanceof ApiDocsRefusal) return refused(error);
    throw error;
  }
}

/** База документации статьи метода для ссылки со страницы проверки; обычная статья: null. */
export async function apiBaseOfArticle(ctx: StaffContext, number: number): Promise<string | null> {
  return run(ctx, (tx) => apiBaseOfArticleTx(tx, number));
}

export type ApiDocsStage = 'draft' | 'in_review' | 'approved';
export type ApiSpecInfo = Pick<ApiSpecRow, 'specId' | 'title' | 'version' | 'fileName' | 'operationCount' | 'publishedOn' | 'createdOn' | 'locale'>;
export type ApiDocsPage = {
  code: string;
  name: Names;
  level: number;
  policy: { steps: number; selfPublish: boolean };
  published: ApiSpecInfo | null;
  draft: (ApiSpecInfo & {
    stage: ApiDocsStage;
    /** Методы и статьи, которые изменит публикация: ссылка на текст статьи. */
    pages: { number: number; title: string; operation: string | null; isNew: boolean }[];
    unchanged: number;
    removed: { number: number; title: string; operation: string | null }[];
    changes: Difference[];
    notes: string[];
    /** Этот сотрудник загрузил или правил версию: по правилу базы публикует другой. */
    isAuthor: boolean;
    /** Ждёт ли решения этого сотрудника и последний ли это шаг. */
    mine: { last: boolean; needsCustomerData: boolean } | null;
    reviewers: StaffMember[];
  }) | null;
  history: ApiSpecInfo[];
  /** В действующей версии есть о чём рассказать в релизе. */
  canRelease: boolean;
};

/** Изменение одной строкой на языке экрана. */
export const apiChangeText = changeText;
const infoOf = ({ specId, title, version, fileName, operationCount, publishedOn, createdOn, locale }: ApiSpecRow): ApiSpecInfo => ({ specId, title, version, fileName, operationCount, publishedOn, createdOn, locale });

/** Страница документации API базы: действующая и готовящаяся версии. Не видна сотруднику или база другого вида: null. */
export async function apiDocsPage(ctx: StaffContext, input: unknown): Promise<ApiDocsPage | null> {
  const data = parseOrThrow(z.strictObject({ code }), input);
  if (ctx.actor.type !== 'staff') return null;
  const directory = await listStaffDirectory(ctx);
  return run(ctx, async (tx, userId) => {
    const space = await spaceByCodeTx(tx, data.code);
    if (!space || space.kind !== 'api') return null;
    const level = await levelTx(tx, space.spaceId);
    if (level < API_DOCS_LEVEL) return null;
    const specs = await apiSpecsTx(tx, space.spaceId);
    const published = specs.find((item) => item.status === 'published') ?? null;
    const draft = specs.find((item) => item.status === 'draft') ?? null;
    const page: ApiDocsPage = {
      code: space.code, name: (await spaceTextsTx(tx, [space.spaceId])).get(space.spaceId)?.names ?? {}, canRelease: published !== null && readerChanges(published.changes).length > 0,
      level, policy: { steps: space.approvalPolicy.steps, selfPublish: space.approvalPolicy.self_publish },
      published: published ? infoOf(published) : null, draft: null, history: specs.filter((item) => item.status === 'superseded').map(infoOf),
    };
    if (!draft) return page;
    const methods = await apiMethodsTx(tx, space.spaceId);
    const working = methods.filter((method) => method.working);
    const stage: ApiDocsStage = working.some((method) => method.working!.state === 'draft') ? 'draft' : working.some((method) => method.working!.state === 'in_review') ? 'in_review' : 'approved';
    const matched = matchMethods(pagesOf((await apiSourceTx(tx, draft.specId))!, draft.locale, specs, draft) as ApiPage[], methods, draft.changes);
    const used = new Set([...matched.values()].map((method) => method.articleId));
    const mine = await myReviewsTx(tx, space.spaceId, userId);
    // Кого можно назначить: правило одно на базу, спрашивается по первой статье версии.
    const sample = working[0] ? await articleByNumberTx(tx, working[0].number) : null;
    const step = mine[0] ? mine[0].step + 1 : 1;
    const allowed = sample && (mine[0] ? step <= space.approvalPolicy.steps : stage === 'draft' && level === KB_LEVEL_MAX)
      ? await allowedReviewersTx(tx, sample, { versionId: working[0]!.working!.versionId, step, requestedBy: userId, candidates: directory.map((member) => member.userId) })
      : new Set<string>();
    const authors = working[0] ? (await tx.execute<{ is: boolean }>(sql`select ${userId}::uuid = any (app.kb_version_authors(${working[0].working!.versionId}::uuid)) as is`)).rows[0]?.is === true : false;
    const policy = sample ? await policyTx(tx, sample.articleId) : space.approvalPolicy;
    page.draft = {
      ...infoOf(draft), stage, isAuthor: authors, changes: readerChanges(draft.changes), notes: await openNotesTx(tx, working.map((method) => method.working!.versionId)),
      pages: working.map((method) => ({ number: method.number, title: method.working!.title, operation: method.operation, isNew: method.published === null })),
      unchanged: matched.size - working.filter((method) => used.has(method.articleId)).length,
      removed: methods.filter((method) => !used.has(method.articleId) && method.status === 'active' && method.published).map((method) => ({ number: method.number, title: method.published!.title, operation: method.operation })),
      mine: mine[0] ? { last: mine[0].step >= policy.steps, needsCustomerData: mine[0].step >= policy.steps && space.maxAudience === 'public' } : null,
      reviewers: directory.filter((member) => allowed.has(member.userId)),
    };
    return page;
  });
}

/** Пунктов релиза за одно нажатие: в релизе не больше 100 пунктов. */
const RELEASE_ITEMS_MAX = 50;

/**
 * Изменения действующей версии пунктами в черновик релиза (план HDK3, В4): новые методы в "новое", остальные в
 * "улучшено", несовместимые первыми и с пометкой. Описание изменения собрано из подписей на трёх языках. Права на
 * релиз проверяет редактор релизов.
 */
export async function addApiChangesToRelease(ctx: StaffContext, input: unknown): Promise<{ added: number }> {
  const data = parseOrThrow(z.strictObject({ code, releaseId: z.uuid() }), input);
  if (!canEditReleases(ctx)) throw new HdkError('forbidden');
  const { changes, articles } = await run(ctx, async (tx) => {
    const space = await apiSpaceTx(tx, data.code, API_DOCS_LEVEL);
    const published = (await apiSpecsTx(tx, space.spaceId)).find((item) => item.status === 'published');
    if (!published) throw new HdkError('conflict');
    const methods = await apiMethodsTx(tx, space.spaceId);
    return { changes: readerChanges(published.changes), articles: new Map(methods.filter((method) => method.status === 'active' && method.published).map((method) => [method.key, method.number])) };
  });
  const draft = await getReleaseDraft(ctx, { releaseId: data.releaseId });
  if (draft.status !== 'draft' || draft.readOnlyLinks) throw new HdkError('conflict');
  const known = new Set(draft.items.map((item) => item.texts.ru));
  const items = changes.map((change) => ({
    kind: change.change === 'added' ? ('new' as const) : ('improved' as const),
    moduleId: null, articleNumber: articles.get(operationKey(change.key)) ?? null, ideaNumber: null, problemNumber: null,
    texts: { ru: changeText(change, 'ru'), uz: changeText(change, 'uz'), en: changeText(change, 'en') },
  })).filter((item) => !known.has(item.texts.ru)).slice(0, Math.min(RELEASE_ITEMS_MAX, 100 - draft.items.length));
  if (items.length === 0) return { added: 0 };
  const { releaseId, revision, version, releasedAt, audience, links, moduleIds, translations } = draft;
  await saveReleaseDraft(ctx, { releaseId, revision, version, releasedAt, audience, ...(links ? { links } : {}), moduleIds, translations, items: [...draft.items, ...items] });
  return { added: items.length };
}
