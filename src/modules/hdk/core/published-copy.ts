import 'server-only';
import { eq, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import { solutionBodyText } from '../checks';
import { collectImageFileIds, safeParseSolutionDoc, type SolutionDoc } from '../doc-schema';
import { HdkError } from '../error';
import { collectReusableBlockIds } from '../reusable-node';
import { kbArticleVersions, kbPublished } from '../schema';
import type { ArticleRow } from './editor';
import type { OriginalText } from './publish';
import { mediaAltCopyStep } from './published-copy-steps/media-alt';
import { reusableCopyStep } from './published-copy-steps/reusable';

// Модуль hdk, слой core: копия для читателей hdk_published (ТЗ 10.5), единственный источник текста для клиента. Сборка
// вынесена из шага 5 publishTx и restoreTranslationCopiesTx (веха K1, задача 0): K1 и K2 добавляют шаги преобразования
// документа копии в COPY_STEPS, не трогая publishTx.

/**
 * Версия, из которой собирается копия. slug: адрес языка; isOutdated: перевод отстал от оригинала (FR-SOL-18).
 * freshAlt: описания изображений из медиатеки, а не из прежней копии той же версии (копия становится публичной,
 * решение 0218).
 */
export type CopyVersion = { versionId: string; locale: Locale; title: string; slug: string; isMachine: boolean; isOutdated: boolean; freshAlt?: boolean };

/**
 * Шаг преобразования документа копии: получает документ после предыдущего шага и отдаёт новый. Работает в транзакции
 * публикации. Порядок шагов это порядок перечня.
 */
export type CopyStep = (tx: Tx, input: { article: ArticleRow; version: CopyVersion; doc: SolutionDoc }) => Promise<SolutionDoc>;

/**
 * Шаги преобразования документа копии. В K0 пусто; веха K1, задача 6: подстановка повторно используемых блоков;
 * задача 4: описание изображений медиатеки на языке копии (после блоков: их изображения тоже получают описание).
 */
export const COPY_STEPS: readonly CopyStep[] = [reusableCopyStep, mediaAltCopyStep];

/**
 * Строка копии для читателей. original: для перевода действующий оригинал, для оригинала null. Машинный перевод клиент
 * видит с пометкой и ссылкой на оригинал (FR-SOL-06); у оригинала пометки нет. Пространство и раздел ставит база.
 */
export async function buildCopyTx(tx: Tx, article: ArticleRow, version: CopyVersion, doc: SolutionDoc, original: OriginalText | null) {
  let copyDoc = doc;
  for (const step of COPY_STEPS) copyDoc = await step(tx, { article, version, doc: copyDoc });
  // Веха K1, задача 1 (KB-59, K-T5): копия для читателей проходит ту же схему, что черновик. Подстановка блоков могла
  // вывести документ за пределы (200 КБ текста, 60 изображений): такая копия не пишется, публикация не проходит.
  if (!safeParseSolutionDoc(copyDoc).success) throw new HdkError('not_ready');
  // "Коротко" и версия Smartup публикуемой версии (веха K1, задача 2): читаются из строки версии, вызовы не меняются.
  const [fields] = await tx
    .select({ summary: kbArticleVersions.summary, productVersion: kbArticleVersions.productVersion })
    .from(kbArticleVersions)
    .where(eq(kbArticleVersions.versionId, version.versionId))
    .limit(1);
  return {
    summary: fields?.summary ?? '',
    productVersion: fields?.productVersion ?? null,
    versionId: version.versionId,
    articleNumber: article.number,
    audience: article.audience,
    // Вид статьи на момент публикации (KB-34).
    type: article.type,
    title: version.title,
    doc: copyDoc,
    bodyText: solutionBodyText(copyDoc),
    slug: version.slug,
    moduleIds: article.moduleId ? [article.moduleId] : [],
    // Файлы только чистые: проверено до публикации.
    fileIds: collectImageFileIds(copyDoc),
    // Блоки, подставленные в копию (веха K1, задача 6): по ним публикация блока находит копии для пересборки.
    reusableBlockIds: collectReusableBlockIds(doc),
    originalLocale: article.originalLocale,
    isMachine: original !== null && version.isMachine,
    isOutdated: version.isOutdated,
    publishedOn: sql`now()`,
  };
}

/** Копия языка статьи: вставка или замена прежней. */
export async function saveCopyTx(tx: Tx, article: ArticleRow, locale: Locale, copy: Awaited<ReturnType<typeof buildCopyTx>>): Promise<void> {
  await tx
    .insert(kbPublished)
    .values({ articleId: article.articleId, locale, ...copy })
    .onConflictDoUpdate({ target: [kbPublished.articleId, kbPublished.locale], set: copy });
}
