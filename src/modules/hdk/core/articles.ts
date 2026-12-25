import 'server-only';
import { randomBytes } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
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

/**
 * Нетронутый черновик сотрудника в том же месте (план HDK3, А2): без заголовка, одна версия, ни разу не сохранён.
 * "Новая статья" открывает его снова, а не копит пустые черновики.
 */
export async function untouchedDraftTx(tx: Tx, input: { ownerId: string; spaceId: string; sectionId: string | null; type: ArticleType; locale: Locale }): Promise<{ articleId: string; number: number; versionId: string } | null> {
  const { rows } = await tx.execute<{ article_id: string; number: string; version_id: string }>(sql`
    select a.article_id, a.number, v.version_id from hdk_articles a join hdk_article_versions v on v.article_id = a.article_id
     where a.owner_id = ${input.ownerId}::uuid and a.created_by = app.user_id() and a.space_id = ${input.spaceId}::uuid
       and a.section_id is not distinct from ${input.sectionId}::uuid and a.type = ${input.type} and a.original_locale = ${input.locale}
       and a.status = 'active' and a.modified_on = a.created_on
       and v.title = '' and v.state = 'draft' and v.modified_on = v.created_on
       and not exists (select 1 from hdk_article_versions o where o.article_id = a.article_id and o.version_id <> v.version_id)
     order by a.number desc limit 1
  `);
  const row = rows[0];
  return row ? { articleId: row.article_id, number: Number(row.number), versionId: row.version_id } : null;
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
