import 'server-only';
import { and, eq } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { safeParseSolutionDoc, type SolutionDoc } from '../doc-schema';
import { kbArticleVersions } from '../schema';
import { changedBlockIds } from '../translation';
import type { ArticleRow } from './editor';

// Чтение оригинала статьи для перевода и публикации (разбор модуля hdk, план MR2, пункт Л): общий файл, чтобы
// publish.ts и translations.ts не брали функции друг у друга (единственный цикл импорта в графе проекта).

/** Действующая опубликованная версия оригинала: с ней сверяется перевод. */
export type OriginalText = { versionId: string; title: string; doc: SolutionDoc };

export async function originalPublishedTx(tx: Tx, article: ArticleRow): Promise<OriginalText | null> {
  const [row] = await tx
    .select({ versionId: kbArticleVersions.versionId, title: kbArticleVersions.title, doc: kbArticleVersions.doc })
    .from(kbArticleVersions)
    .where(and(eq(kbArticleVersions.articleId, article.articleId), eq(kbArticleVersions.locale, article.originalLocale), eq(kbArticleVersions.state, 'published')))
    .limit(1);
  if (!row) return null;
  const doc = safeParseSolutionDoc(row.doc);
  return doc.success ? { versionId: row.versionId, title: row.title, doc: doc.data } : null;
}

/**
 * Блоки оригинала, изменившиеся с той версии, с которой сделан перевод (UX-W-06). Перевод без отметки версии:
 * изменившимся считается всё.
 */
export async function changedSinceTx(tx: Tx, articleId: string, sourceVersionId: string | null, current: SolutionDoc): Promise<string[]> {
  const all = current.blocks.map((block) => block.attrs.id);
  if (!sourceVersionId) return all;
  const [source] = await tx
    .select({ doc: kbArticleVersions.doc })
    .from(kbArticleVersions)
    .where(and(eq(kbArticleVersions.versionId, sourceVersionId), eq(kbArticleVersions.articleId, articleId)))
    .limit(1);
  const parsed = safeParseSolutionDoc(source?.doc);
  return parsed.success ? changedBlockIds(parsed.data, current) : all;
}
