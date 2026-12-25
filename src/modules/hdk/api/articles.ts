import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { LOCALES, type Locale } from '@/i18n/locales';
import type { StaffContext } from '@/modules/hdc/api';
import type { ClientContext } from '@/modules/hdu/api/orgs';
import { createDraftTx, publishedByNumberTx, untouchedDraftTx } from '../core/articles';
import { defaultSpaceFor, requireLevel, requireLevelInDefault } from '../core/levels';
import { spaceByCodeTx } from '../core/spaces';
import { safeParseSolutionDoc, solutionDocSchema, type SolutionDoc } from '../doc-schema';
import { HdkError, parseOrThrow, pgCodeOf } from '../error';
import { ARTICLE_NUMBER_MAX, ARTICLE_TYPE_RULES, ARTICLE_TYPES, type ArticleType, KB_LEVELS, type KbAudience, SPACE_CODE_PATTERN, STAFF_AUDIENCES, SUMMARY_MAX, TITLE_MAX } from '../pref';

// Модуль hdk, слой api: черновик решения и чтение опубликованного решения (план M5, задача 2). Редактор, автосохранение,
// публикация и страницы появятся в задачах 3 и 4 и будут строиться на этих функциях.
//
// Права проверяются дважды: здесь по уровню в пространстве (с вехи K2, задача 3, решение 0211; на этапе 1 по роли) и в
// базе политиками. Клиент получает текст решения только
// из hdk_published (ТЗ 10.5): эта функция другой таблицы для него не читает, а документ перед выдачей снова проходит
// схему, чтобы страница рисовала только закрытый список блоков.

export type { SolutionDoc } from '../doc-schema';

const locale = z.enum(LOCALES);
const draftInput = z
  .strictObject({
    locale,
    title: z.string().trim().max(TITLE_MAX),
    // Сотрудник ставит только internal и clients: public с K2 (решение 0190).
    audience: z.enum(STAFF_AUDIENCES),
    moduleId: z.uuid().optional(),
    doc: solutionDocSchema.optional(),
    // Веха K1, задача 5 (решение 0205): шаблон вида и языка; 'default' это шаблон по умолчанию, а doc запасной путь,
    // если строки шаблона нет. Нужен шаблон или doc; выбранный шаблон важнее doc.
    templateId: z.union([z.uuid(), z.literal('default')]).optional(),
    // Веха K0, задача 5 (решение 0193): вид и пространство по коду необязательны. Без пространства статья идёт в
    // пространство своей аудитории (триггер базы), без вида это решение.
    type: z.enum(ARTICLE_TYPES).optional(),
    spaceCode: z.string().regex(SPACE_CODE_PATTERN).optional(),
    // Веха K1, задача 9: раздел выбранного пространства ("Новая статья", SK1 шаг 1). Раздел другого пространства
    // отклоняет база (hdk_articles_f6).
    sectionId: z.uuid().optional(),
    // Поле "Коротко" первого черновика (решение 0209): обязательно при публикации, автор может задать его сразу. Те же
    // пределы, что у сохранения черновика; два предложения проверяет пункт готовности.
    summary: z.string().trim().max(SUMMARY_MAX).optional(),
  })
  .refine((data) => !data.type || (ARTICLE_TYPE_RULES[data.type].audiences as readonly string[]).includes(data.audience))
  .refine((data) => data.doc !== undefined || data.templateId !== undefined)
  .refine((data) => !data.sectionId || data.spaceCode !== undefined);

/** Код ошибки PostgreSQL: withActor бросает ошибку драйвера с полем code. */
const publishedInput = z.strictObject({ number: z.int().positive().max(ARTICLE_NUMBER_MAX), locale });

/** Новое решение: статья и черновик на языке оригинала. Создаёт автор (уровень 2) в пространстве, куда ляжет статья. */
export async function createDraftArticle(ctx: StaffContext, input: unknown, { reuseUntouched = false } = {}): Promise<{ articleId: string; number: number; versionId: string }> {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
  const { spaceCode, ...data } = parseOrThrow(draftInput, input);
  try {
    return await withActor(ctx.actor, async (tx) => {
      // Пространство, которого актор не видит (уровень 0), для него не существует.
      const space = spaceCode ? await spaceByCodeTx(tx, spaceCode) : null;
      if (spaceCode && !space) throw new HdkError('not_found');
      // Без выбранного пространства статья ложится в пространство своей аудитории (триггер app.hdk_articles_space).
      if (space) await requireLevel(tx, space.spaceId, KB_LEVELS.author);
      else await requireLevelInDefault(tx, defaultSpaceFor(data.audience), KB_LEVELS.author);
      const { doc, templateId, ...rest } = data;
      const untouched = reuseUntouched && space
        ? await untouchedDraftTx(tx, { ownerId: ctx.actor.userId, spaceId: space.spaceId, sectionId: data.sectionId ?? null, type: data.type ?? 'solution', locale: data.locale })
        : null;
      if (untouched) return untouched;
      const source: { doc: SolutionDoc; templateId?: 'default' } | { templateId: string } =
        doc && (!templateId || templateId === 'default') ? { doc, ...(templateId === 'default' ? { templateId } : {}) } : { templateId: templateId! };
      return createDraftTx(tx, { ...rest, ...source, moduleId: data.moduleId ?? null, ownerId: ctx.actor.userId, ...(space ? { spaceId: space.spaceId } : {}) });
    });
  } catch (error) {
    if (error instanceof HdkError) throw error;
    // Уровень в пространстве ниже автора: политика вставки базы.
    if (pgCodeOf(error) === '42501') throw new HdkError('forbidden');
    // Статья шире пространства (hdk_articles_c11).
    if (pgCodeOf(error) === '23514') throw new HdkError('conflict');
    // Раздел не этого пространства или неизвестный (hdk_articles_f6).
    if (pgCodeOf(error) === '23503') throw new HdkError('invalid_input');
    throw error;
  }
}

export type PublishedSolution = {
  articleId: string;
  number: number;
  locale: Locale;
  originalLocale: Locale;
  audience: KbAudience;
  title: string;
  slug: string;
  doc: SolutionDoc;
  moduleIds: string[];
  fileIds: string[];
  isMachine: boolean;
  isOutdated: boolean;
  publishedOn: Date;
  /** Веха K1, задача 2: "коротко" и версия Smartup опубликованной версии. */
  summary: string;
  productVersion: string | null;
  /** Веха K4, поток Г: вид статьи. Виды из UNLISTED_TYPES клиенту страницей не показываются (решение 0229, п. 3). */
  type: ArticleType;
};

/**
 * Опубликованное решение по номеру и языку от имени читателя. Клиенту база отдаёт только решения для клиентов;
 * черновик, архивное и внутреннее решение для него не существуют (null). Документ, не прошедший схему, не отдаётся.
 */
export async function readPublishedSolution(ctx: Pick<ClientContext, 'actor'> | StaffContext, input: unknown): Promise<PublishedSolution | null> {
  const data = parseOrThrow(publishedInput, input);
  const row = await withActor(ctx.actor, (tx) => publishedByNumberTx(tx, data.number, data.locale));
  if (!row) return null;
  const doc = safeParseSolutionDoc(row.doc);
  if (!doc.success) return null;
  return {
    articleId: row.articleId,
    number: row.articleNumber,
    locale: row.locale,
    originalLocale: row.originalLocale,
    audience: row.audience,
    title: row.title,
    slug: row.slug,
    doc: doc.data,
    moduleIds: row.moduleIds,
    fileIds: row.fileIds,
    isMachine: row.isMachine,
    isOutdated: row.isOutdated,
    publishedOn: row.publishedOn,
    summary: row.summary,
    productVersion: row.productVersion,
    type: row.type,
  };
}
