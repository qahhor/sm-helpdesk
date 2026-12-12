import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { LOCALES, type Locale } from '@/i18n/locales';
import { enqueue, type StaffContext } from '@/modules/hdc/api';
import { articleByNumberTx, currentVersion, foreignFileIdsTx, type ListRow, listArticlesTx, restoreVersionTx, saveDraftTx, updateMetaTx, versionByIdTx, versionsTx } from '../core/editor';
import { originalPublishedTx, type Review, reviewTx } from '../core/publish';
import { changedSinceTx, languagesTx, type LanguageRow } from '../core/translations';
import { MAX_BLOCKS, safeParseSolutionDoc, solutionDocSchema, type SolutionDoc } from '../doc-schema';
import type { MergeFields } from '../coedit-merge';
import { HdkError } from '../error';
import { type LockHolder, lockHolderOf, type LockReleasedBy, releasedByOf } from './locks';
import { readAllowedDomains } from './publish';
import { assertBlocksUsableTx } from '../core/reusable';
import { assertArticleLinksVisibleTx, publishedLinkTargetsTx } from '../core/article-links';
import { withImageSizesTx } from '../core/media';
import { solutionNumbersTx } from './refs';
import { spaceByCodeTx, spaceByIdTx } from '../core/spaces';
import { levelIn, requireLevel } from '../core/levels';
import {
  ARTICLE_NUMBER_MAX,
  CHANGE_NOTE_MAX,
  PRODUCT_VERSION_PATTERN,
  SUMMARY_MAX,
  ARTICLE_TYPE_RULES,
  ARTICLE_TYPES,
  type ArticleType,
  KB_LEVELS,
  type KbAudience,
  REVISION_MAX,
  SOLUTION_LIST_STATUSES,
  SPACE_CODE_PATTERN,
  STAFF_AUDIENCES,
  TITLE_MAX,
  type VersionState,
} from '../pref';

// Модуль hdk, слой api: редактор решения, версии, список (план M5, задача 3; UX-W-01..05, 10). Права с вехи K2
// (задача 3, решение 0211): читает уровень 1, пишет уровень 2 (автор), публикует уровень 4 в пространстве статьи
// (ТЗ 18.5); без уровня автора редактор только для чтения. База проверяет то же политиками. Документ проходит
// закрытую схему до записи (ТЗ 18.10).

export type { ListRow as SolutionListRow } from '../core/editor';
export type { Review as SolutionReview } from '../core/publish';
export type { LanguageRow as SolutionLanguage } from '../core/translations';
export type { InvariantIssue } from '../translation';

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  return parsed.data;
}

/** Код ошибки PostgreSQL: withActor бросает ошибку драйвера с полем code. */
const pgCode = (error: unknown): string | undefined => (error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : undefined);

export { canWriteSolutions } from './levels';

/** Только сотрудник; уровень автора в пространстве статьи проверяется в транзакции (requireLevel). */
function requireWriter(ctx: StaffContext): void {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
}

const locale = z.enum(LOCALES);
const number = z.coerce.number().int().positive().max(ARTICLE_NUMBER_MAX);
const revision = z.string().min(1).max(REVISION_MAX);
const listInput = z.strictObject({
  status: z.enum(SOLUTION_LIST_STATUSES).optional(),
  moduleId: z.uuid().optional(),
  locale: locale.optional(),
  mine: z.boolean().optional(),
  review: z.boolean().optional(),
  /** Решение по языку оригинала и названию (hub seed:pilot): список ограничен 200 строками, поиск по ключу нет. */
  original: z.strictObject({ locale, title: z.string().trim().min(1).max(TITLE_MAX) }).optional(),
  /** Веха K0, задача 3: пространство по коду и раздел; sectionId null: статьи без раздела. */
  spaceCode: z.string().regex(SPACE_CODE_PATTERN).optional(),
  sectionId: z.uuid().nullable().optional(),
  /** Веха K0, задача 4: статьи с этим тегом (решение 0192). */
  tagId: z.uuid().optional(),
  /** Веха K2: "Требуют проверки" (KB-21). */
  verification: z.boolean().optional(),
});
const saveInput = z.strictObject({
  number,
  locale,
  versionId: z.uuid(),
  revision,
  title: z.string().trim().max(TITLE_MAX),
  doc: solutionDocSchema,
  // Веха K1, задача 2: необязательны, прежние вызовы поля не меняют. Пустая версия Smartup: не указана.
  summary: z.string().trim().max(SUMMARY_MAX).optional(),
  productVersion: z.union([z.literal(''), z.string().regex(PRODUCT_VERSION_PATTERN)]).optional(),
  changeNote: z.string().trim().max(CHANGE_NOTE_MAX).optional(),
  // EXT1-4c (решение 0346): отпечатки основы по блокам верхнего уровня и полям (coedit-merge.ts).
  baseHashes: z
    .record(z.string().regex(/^(?:[A-Za-z0-9_-]{8,40}|\$title|\$summary|\$changeNote|\$productVersion)$/), z.string().regex(/^[0-9a-z]{1,16}$/))
    .refine((value) => Object.keys(value).length <= MAX_BLOCKS + 10)
    .optional(),
});
const restoreInput = z.strictObject({ number, locale, versionId: z.uuid() });
// Аудитория public не ставится ни одной точкой входа сотрудника (решение 10 плана K0, решения 0188, пункт 5, и 0190);
// с K2 её открывает только публикация (решение 0212).
// Вид, пространство и раздел (веха K0, задача 3) необязательны: прежние вызовы меняют только модуль и аудиторию.
const metaInput = z
  .strictObject({
    number,
    moduleId: z.uuid().nullable(),
    // Веха K2, поток Д (решение 0212, п. 11): public только как "оставить как есть" у уже публичной статьи, сделать
    // статью публичной может только публикующий при публикации (18.8, строка 4426); проверка ниже и в базе.
    audience: z.enum([...STAFF_AUDIENCES, 'public']),
    type: z.enum(ARTICLE_TYPES).optional(),
    spaceCode: z.string().regex(SPACE_CODE_PATTERN).optional(),
    sectionId: z.uuid().nullable().optional(),
  })
  .refine((data) => !data.type || (ARTICLE_TYPE_RULES[data.type].audiences as readonly string[]).includes(data.audience === 'public' ? 'clients' : data.audience));

/** Список решений с фильтрами; mine: "Мои задачи" сотрудника (UX-W-10). */
export async function listSolutions(ctx: StaffContext, input: unknown): Promise<ListRow[]> {
  const data = parse(listInput, input);
  return withActor(ctx.actor, async (tx) => {
    // Пространство не видно сотруднику (уровень 0): пустой список, а не все решения.
    const space = data.spaceCode ? await spaceByCodeTx(tx, data.spaceCode) : null;
    if (data.spaceCode && !space) return [];
    return listArticlesTx(tx, {
      ...(data.status ? { status: data.status } : {}),
      ...(data.moduleId ? { moduleId: data.moduleId } : {}),
      ...(data.locale ? { locale: data.locale } : {}),
      ...(data.mine ? { mineOf: ctx.actor.userId } : {}),
      ...(data.review ? { review: true } : {}),
      ...(data.original ? { original: data.original } : {}),
      ...(space ? { spaceId: space.spaceId } : {}),
      ...(data.sectionId !== undefined ? { sectionId: data.sectionId } : {}),
      ...(data.tagId ? { tagId: data.tagId } : {}),
      ...(data.verification ? { verification: true } : {}),
    });
  });
}

export type EditorVersion = {
  versionId: string;
  number: number;
  state: VersionState;
  title: string;
  isMachine: boolean;
  modifiedOn: Date;
  /** Веха K1, задача 2: что изменилось и версия Smartup для истории. */
  changeNote: string;
  productVersion: string | null;
};

export type SolutionEditorState = {
  articleId: string;
  number: number;
  moduleId: string | null;
  audience: KbAudience;
  /** Вид, пространство и раздел (веха K0, задача 3). */
  type: ArticleType;
  spaceId: string;
  sectionId: string | null;
  originalLocale: Locale;
  archived: boolean;
  locale: Locale;
  /** Что открывает редактор: черновик, иначе опубликованная версия. */
  current: {
    versionId: string;
    number: number;
    state: VersionState;
    title: string;
    doc: SolutionDoc;
    isMachine: boolean;
    revision: string;
    /** Веха K1, задача 2: "коротко", версия Smartup, что изменилось; основа черновика поверх опубликованной. */
    summary: string;
    productVersion: string | null;
    changeNote: string;
    basedOnVersionId: string | null;
  };
  publishedVersionId: string | null;
  versions: EditorVersion[];
  /** Черновик AI-сотрудника (веха M8b, решение 22) и номер решения, правку которого он предлагает. */
  agentDraft: { revisesNumber: number | null } | null;
  canWrite: boolean;
  canPublish: boolean;
  /** Находки FR-SOL-04 и панель готовности открытой версии (UX-W-07). */
  review: Review;
  /** Языки статьи: оригинал и переводы с их состоянием (UX-W-06). */
  languages: LanguageRow[];
  /** Для перевода: опубликованный оригинал рядом с переводом и его блоки, изменившиеся с версии перевода. */
  original: { title: string; doc: SolutionDoc; changedBlockIds: string[] } | null;
};

/** Состояние редактора по номеру решения. Языки переводов появятся в задаче 6: пока язык оригинала. */
export async function solutionEditorState(ctx: StaffContext, input: unknown): Promise<SolutionEditorState | null> {
  const data = parse(z.strictObject({ number, locale: locale.optional() }), input);
  const allowedDomains = await readAllowedDomains();
  return withActor(ctx.actor, async (tx) => {
    const article = await articleByNumberTx(tx, data.number);
    if (!article) return null;
    const lang = data.locale ?? article.originalLocale;
    const versions = await versionsTx(tx, article.articleId, lang);
    const original = lang === article.originalLocale ? null : await originalPublishedTx(tx, article);
    const current = currentVersion(versions);
    if (!current) return null;
    const doc = safeParseSolutionDoc(current.doc);
    const level = await levelIn(tx, article.spaceId);
    // Документ в базе прошёл схему при записи; если схема с тех пор сузилась, редактор открывает пустой документ.
    const safeDoc: SolutionDoc = doc.success ? doc.data : { version: 1, blocks: [] };
    return {
      articleId: article.articleId,
      number: article.number,
      moduleId: article.moduleId,
      audience: article.audience,
      type: article.type,
      spaceId: article.spaceId,
      sectionId: article.sectionId,
      originalLocale: article.originalLocale,
      archived: article.status === 'archived',
      agentDraft: article.isAgentDraft ? { revisesNumber: article.revisesArticleId ? ((await solutionNumbersTx(tx, [article.revisesArticleId])).get(article.revisesArticleId) ?? null) : null } : null,
      locale: lang,
      current: {
        versionId: current.versionId,
        number: current.number,
        state: current.state,
        title: current.title,
        doc: safeDoc,
        isMachine: current.isMachine,
        revision: current.revision,
        summary: current.summary,
        productVersion: current.productVersion,
        changeNote: current.changeNote,
        basedOnVersionId: current.basedOnVersionId,
      },
      publishedVersionId: versions.find((v) => v.state === 'published')?.versionId ?? null,
      versions: versions.map((v) => ({
        versionId: v.versionId,
        number: v.number,
        state: v.state,
        title: v.title,
        isMachine: v.isMachine,
        modifiedOn: v.modifiedOn,
        changeNote: v.changeNote,
        productVersion: v.productVersion,
      })),
      canWrite: level >= KB_LEVELS.author,
      canPublish: level >= KB_LEVELS.publisher,
      review: await reviewTx(
        tx,
        article,
        { title: current.title, doc: safeDoc, isMachine: current.isMachine, sourceVersionId: current.sourceVersionId, untrustedConfirmed: current.untrustedConfirmed, summary: current.summary },
        allowedDomains,
        original,
      ),
      languages: await languagesTx(tx, article),
      original: original ? { title: original.title, doc: original.doc, changedBlockIds: await changedSinceTx(tx, article.articleId, current.sourceVersionId, original.doc) } : null,
    };
  });
}

export type SaveResult =
  | { status: 'saved'; versionId: string; revision: string; review: Review; merged?: { title: string; doc: SolutionDoc; fields: MergeFields } }
  // EXT1-4c: клиент изменил блоки, которые изменил или занял другой автор (идентификаторы блоков и полей $title...).
  | { status: 'blockConflict'; blocks: string[] }
  | { status: 'conflict' }
  | { status: 'locked'; holder: LockHolder }
  // Решение 0209: блокировку держателя снял управляющий пространством, ничего не записано.
  | { status: 'released'; by: LockReleasedBy };

/**
 * Автосохранение черновика (UX-W-04) с проверкой версии строки. Изменили в другой вкладке: конфликт, текст на
 * странице не теряется. Изображения документа только из файлов этой статьи.
 */
export async function saveSolutionDraft(ctx: StaffContext, input: unknown): Promise<SaveResult> {
  requireWriter(ctx);
  const data = parse(saveInput, input);
  const allowedDomains = await readAllowedDomains();
  const fields = {
    ...(data.summary !== undefined ? { summary: data.summary } : {}),
    ...(data.productVersion !== undefined ? { productVersion: data.productVersion === '' ? null : data.productVersion } : {}),
    ...(data.changeNote !== undefined ? { changeNote: data.changeNote } : {}),
  };
  try {
    const result = await withActor(ctx.actor, async (tx) => {
      const article = await articleByNumberTx(tx, data.number);
      if (!article) throw new HdkError('not_found');
      await requireLevel(tx, article.spaceId, KB_LEVELS.author);
      if ((await foreignFileIdsTx(tx, article.articleId, data.doc)).length > 0) throw new HdkError('invalid_input');
      // Размеры картинок из медиатеки (план IMP2, решение 8): сохраняется и проверяется документ с ними.
      const doc = await withImageSizesTx(tx, data.doc);
      // Веха K1, задача 1: ссылка на статью только на статью, видимую автору (K-T3).
      await assertArticleLinksVisibleTx(tx, doc);
      // Веха K1, задача 6: повторно используемые блоки видимы, действуют и не уже статьи (база проверяет то же).
      await assertBlocksUsableTx(tx, article, doc);
      const saved = await saveDraftTx(tx, {
        articleId: article.articleId,
        locale: data.locale,
        baseVersionId: data.versionId,
        revision: data.revision,
        title: data.title,
        doc,
        ...fields,
        // Веха K1, задача 3: сохранение берёт и продлевает блокировку языка за сотрудником запроса.
        holderId: ctx.actor.userId,
        ...(data.baseHashes ? { baseHashes: data.baseHashes } : {}),
      });
      if (saved === null) throw new HdkError('not_found');
      if (saved === 'conflict') return { status: 'conflict' } as const;
      if ('blockConflict' in saved) return { status: 'blockConflict', blocks: saved.blockConflict } as const;
      if ('locked' in saved) return { status: 'locked', lock: saved.locked } as const;
      if ('released' in saved) return { status: 'released', releasedBy: saved.released.releasedBy! } as const;
      // Находки и готовность по сохранённому тексту: редактор подсвечивает их после каждого сохранения.
      const savedVersion = await versionByIdTx(tx, article.articleId, data.locale, saved.versionId);
      const original = data.locale === article.originalLocale ? null : await originalPublishedTx(tx, article);
      const content = { title: 'merged' in saved ? saved.merged.title : data.title, doc: 'merged' in saved ? saved.merged.doc : doc, isMachine: savedVersion?.isMachine ?? false, sourceVersionId: savedVersion?.sourceVersionId ?? null, summary: savedVersion?.summary ?? '' };
      const review = await reviewTx(tx, article, content, allowedDomains, original);
      return { status: 'saved', versionId: saved.versionId, revision: saved.revision, review, ...('merged' in saved ? { merged: saved.merged } : {}) } as const;
    });
    if (result.status === 'released') return { status: 'released', by: await releasedByOf(result.releasedBy) };
    if (result.status !== 'locked') return result;
    // Имя держателя из справочника после транзакции: справочник читается своей.
    const holder = await lockHolderOf(ctx, result.lock);
    return holder ? { status: 'locked', holder } : { status: 'conflict' };
  } catch (error) {
    // Два первых сохранения после публикации одновременно: второе упирается в единственный черновик на язык.
    if (pgCode(error) === '23505') return { status: 'conflict' };
    // Блокировку взял другой сотрудник между проверкой и записью: триггер версий отклонил запись (KB-45).
    if (pgCode(error) === '55P03') return { status: 'conflict' };
    throw error;
  }
}

/** Возврат к прежней версии: её текст становится черновиком (UX-W-04). */
export async function restoreSolutionVersion(ctx: StaffContext, input: unknown): Promise<void> {
  requireWriter(ctx);
  const data = parse(restoreInput, input);
  await withActor(ctx.actor, async (tx) => {
    const article = await articleByNumberTx(tx, data.number);
    if (!article) throw new HdkError('not_found');
    await requireLevel(tx, article.spaceId, KB_LEVELS.author);
    const restored = await restoreVersionTx(tx, article, data.locale, data.versionId, ctx.actor.userId);
    if (!restored) throw new HdkError('not_found');
    // Черновик языка правит другой сотрудник (KB-45): возврат не затирает его правку.
    if ('locked' in restored) throw new HdkError('conflict');
  });
}

/** Где статья после правки: экран редактора показывает пространство и раздел, куда её перенёс переключатель аудитории. */
export type SolutionPlacement = { spaceCode: string; sectionId: string | null; audience: KbAudience; type: ArticleType };

/**
 * Модуль и флаг "только через сотрудника" (аудитория internal, FR-SOL-17), вид, пространство и раздел. Сузить может
 * любой, кто пишет черновики; открыть опубликованное решение клиентам только публикующий (триггер базы).
 */
export async function saveSolutionMeta(ctx: StaffContext, input: unknown): Promise<SolutionPlacement> {
  requireWriter(ctx);
  const data = parse(metaInput, input);
  let changed: { articleId: string } | null = null;
  let placement: SolutionPlacement;
  try {
    ({ changed, placement } = await withActor(ctx.actor, async (tx) => {
      const article = await articleByNumberTx(tx, data.number);
      if (!article) throw new HdkError('not_found');
      await requireLevel(tx, article.spaceId, KB_LEVELS.author);
      if (article.status !== 'active') throw new HdkError('forbidden');
      if (data.audience === 'public' && article.audience !== 'public') throw new HdkError('forbidden');
      const space = data.spaceCode ? await spaceByCodeTx(tx, data.spaceCode) : null;
      if (data.spaceCode && !space) throw new HdkError('not_found');
      await updateMetaTx(tx, article, {
        moduleId: data.moduleId,
        audience: data.audience,
        ...(data.type ? { type: data.type } : {}),
        ...(space ? { spaceId: space.spaceId } : {}),
        ...(data.sectionId !== undefined ? { sectionId: data.sectionId } : {}),
      });
      // Пространство и раздел мог поменять триггер базы (переключатель аудитории): читаем строку заново.
      const after = (await articleByNumberTx(tx, data.number)) ?? article;
      const afterSpace = await spaceByIdTx(tx, after.spaceId);
      return {
        changed: article.moduleId !== data.moduleId ? { articleId: article.articleId } : null,
        placement: { spaceCode: afterSpace?.code ?? '', sectionId: after.sectionId, audience: after.audience, type: after.type },
      };
    }));
  } catch (error) {
    if (pgCode(error) === '42501') throw new HdkError('forbidden');
    // Модуль не из справочника, раздел из другого пространства.
    if (pgCode(error) === '23503') throw new HdkError('invalid_input');
    // Статья шире пространства, регламент не internal (ограничения hdk_articles_c11, c12): сначала сузить аудиторию.
    if (pgCode(error) === '23514') throw new HdkError('conflict');
    throw error;
  }
  // Модуль даёт прибавку в подсказке (решение 17): строки индекса берут его из статьи. Аудиторию индекс получает
  // каскадом от копии для читателей сразу, без задачи.
  if (changed) await enqueue('kb.index', changed);
  return placement;
}


export type SolutionLanguages = { number: number; originalLocale: Locale; archived: boolean; originalPublished: boolean; canWrite: boolean; languages: LanguageRow[] };

/** Языки решения для переключателя и экрана "перевода пока нет" (UX-W-06). */
export async function solutionLanguages(ctx: StaffContext, input: unknown): Promise<SolutionLanguages | null> {
  const data = parse(z.strictObject({ number }), input);
  return withActor(ctx.actor, async (tx) => {
    const article = await articleByNumberTx(tx, data.number);
    if (!article) return null;
    return {
      number: article.number,
      originalLocale: article.originalLocale,
      archived: article.status === 'archived',
      originalPublished: (await originalPublishedTx(tx, article)) !== null,
      canWrite: (await levelIn(tx, article.spaceId)) >= KB_LEVELS.author,
      languages: await languagesTx(tx, article),
    };
  });
}

const linksInput = z.strictObject({ numbers: z.array(number).max(MAX_BLOCKS), locale });

/**
 * Ссылки на статьи для предпросмотра сотрудника (веха K1, задача 1): заголовок опубликованной копии, видимой сотруднику,
 * адрес его рабочего места. Статья не видна или ещё не опубликована: в ответе её нет ("Статья недоступна").
 */
export async function staffArticleLinks(ctx: StaffContext, input: unknown): Promise<Map<number, { title: string; href: string }>> {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
  const data = parse(linksInput, input);
  const targets = await withActor(ctx.actor, (tx) => publishedLinkTargetsTx(tx, data.numbers, [data.locale, ...LOCALES.filter((l) => l !== data.locale)]));
  return new Map([...targets].map(([n, target]) => [n, { title: target.title, href: `/${data.locale}/agent/solutions/${n}` }]));
}
