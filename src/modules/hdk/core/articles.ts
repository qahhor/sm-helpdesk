import 'server-only';
import { randomBytes } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import { HdkError } from '../error';
import { assertArticleLinksVisibleTx } from './article-links';
import { withImageSizesTx } from './media';
import { type ArticleType, type KbAudience, TEMPLATE_TYPES, type TemplateType } from '../pref';
import { kbArticles, kbArticleTranslations, kbArticleVersions, kbPublished } from '../schema';
import { safeParseSolutionDoc, type SolutionDoc } from '../doc-schema';
import { withNewIds } from '../template';
import { defaultTemplateTx, templateByIdTx } from './templates';

// Модуль hdk, слой core: статьи и копия для читателей внутри withActor (план M5, задача 2). Права проверяет слой api
// и ещё раз база (политики 0071): черновик пишут роли черновиков, копию hdk_published только публикация (задача 4).

/**
 * Новый черновик. type, spaceId, sectionId (веха K0, задача 3): не задано: решение в пространстве по аудитории
 * (internal во "Внутреннем", clients в "Для клиентов"), так его ставит триггер базы (решение 9 плана K0).
 */
export type NewDraft = {
  locale: Locale;
  title: string;
  audience: KbAudience;
  moduleId: string | null;
  ownerId: string | null;
  type?: ArticleType;
  spaceId?: string;
  sectionId?: string | null;
  /** Поле "Коротко" первого черновика (решение 0209); нет: пустое. */
  summary?: string;
} & (
  | { doc: SolutionDoc; templateId?: 'default' }
  /**
   * Веха K1, задача 5 (решение 0205): документ из шаблона hdk_templates с новыми идентификаторами блоков. Шаблон того
   * же вида и языка, иначе неверный ввод. 'default': шаблон по умолчанию вида и языка, без строки шаблона doc.
   */
  | { doc?: undefined; templateId: string }
);

/** Идентификатор блока статьи из шаблона: 16 знаков base64url, как у заготовки редактора. */
const newBlockId = () => randomBytes(12).toString('base64url');

const isTemplateType = (type: ArticleType): type is TemplateType => (TEMPLATE_TYPES as readonly string[]).includes(type);

/** Документ нового черновика: из шаблона (templateId) или переданный. */
async function draftDocTx(tx: Tx, input: NewDraft): Promise<SolutionDoc> {
  if (!input.templateId) return input.doc!;
  const type = input.type ?? 'solution';
  const byDefault = input.templateId === 'default';
  const row = !isTemplateType(type) ? null : byDefault ? await defaultTemplateTx(tx, type, input.locale) : await templateByIdTx(tx, input.templateId);
  if (!row) {
    if (byDefault && input.doc) return input.doc;
    throw new HdkError(byDefault || isTemplateType(type) ? 'not_found' : 'invalid_input');
  }
  if (row.type !== type || row.locale !== input.locale) throw new HdkError('invalid_input');
  const parsed = safeParseSolutionDoc(row.doc);
  if (!parsed.success) throw new HdkError('invalid_input');
  return withNewIds(parsed.data, newBlockId);
}

/** Новая статья с первым черновиком на языке оригинала и строкой этого языка. */
export async function createDraftTx(tx: Tx, input: NewDraft): Promise<{ articleId: string; number: number; versionId: string }> {
  // Размеры картинок из медиатеки (план IMP2, решение 8).
  const doc = await withImageSizesTx(tx, await draftDocTx(tx, input));
  await assertArticleLinksVisibleTx(tx, doc);
  const [article] = await tx
    .insert(kbArticles)
    .values({
      audience: input.audience,
      moduleId: input.moduleId,
      ownerId: input.ownerId,
      originalLocale: input.locale,
      ...(input.type ? { type: input.type } : {}),
      ...(input.spaceId ? { spaceId: input.spaceId } : {}),
      ...(input.sectionId ? { sectionId: input.sectionId } : {}),
    })
    .returning({ articleId: kbArticles.articleId, number: kbArticles.number });
  const [version] = await tx
    .insert(kbArticleVersions)
    .values({ articleId: article!.articleId, locale: input.locale, number: 1, title: input.title, doc, ...(input.summary ? { summary: input.summary } : {}) })
    .returning({ versionId: kbArticleVersions.versionId });
  await tx.insert(kbArticleTranslations).values({ articleId: article!.articleId, locale: input.locale, draftVersionId: version!.versionId, status: 'reviewed' });
  return { articleId: article!.articleId, number: article!.number, versionId: version!.versionId };
}

export type PublishedRow = typeof kbPublished.$inferSelect;

/** Строка копии по номеру и языку. Что из неё видно актору, решает политика: клиенту только audience = clients. */
export async function publishedByNumberTx(tx: Tx, number: number, locale: Locale): Promise<PublishedRow | null> {
  const [row] = await tx
    .select()
    .from(kbPublished)
    .where(and(eq(kbPublished.articleNumber, number), eq(kbPublished.locale, locale)))
    .limit(1);
  return row ?? null;
}
