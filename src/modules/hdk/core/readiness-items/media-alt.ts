import 'server-only';
import { sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import { collectImageFileIds, type SolutionDoc } from '../../doc-schema';
import type { ArticleRow } from '../editor';
import { mediaFactsTx } from '../media';
import type { ReadinessItem } from './index';

// Пункт готовности "описание изображений" (веха K1, задача 4; KB-41; решение 0204, пункт 6 плана K1): у статьи для
// клиентов или публичной каждое изображение описано на языке версии, описанием медиатеки или своим атрибутом alt
// документа (явная замена). Иначе публикация закрыта: незрячий читатель не узнает, что на снимке. У внутренней
// статьи пункт выполнен всегда.
//
// Язык версии в пункт не передаётся (перечень задачи 0): он находится по документу среди версий статьи, как у пункта
// повторно используемых блоков. Документ ещё не сохранён: язык оригинала статьи.

type ImageAttrs = { fileId: string; alt: string | null };

function images(doc: SolutionDoc): ImageAttrs[] {
  const found: ImageAttrs[] = [];
  const walk = (node: { type: string; attrs?: unknown; content?: unknown }) => {
    if (node.type === 'image') found.push(node.attrs as ImageAttrs);
    if (Array.isArray(node.content)) for (const child of node.content) if (child && typeof child === 'object') walk(child as { type: string });
  };
  doc.blocks.forEach(walk);
  return found;
}

/** Языки версий статьи с этим документом; нет таких: язык оригинала. */
export async function docLocalesTx(tx: Tx, article: ArticleRow, doc: SolutionDoc): Promise<Locale[]> {
  const found = await tx.execute<{ locale: Locale }>(sql`
    select distinct v.locale from hdk_article_versions v where v.article_id = ${article.articleId}::uuid and v.doc = ${JSON.stringify(doc)}::jsonb`);
  return found.rows.length > 0 ? found.rows.map((row) => row.locale) : [article.originalLocale];
}

export const mediaAltItem: ReadinessItem = {
  key: 'mediaAlt',
  check: async (tx, { article, doc }) => {
    if (article.audience === 'internal') return { ok: true, blocking: true };
    const list = images(doc);
    if (list.length === 0) return { ok: true, blocking: true };
    const locales = await docLocalesTx(tx, article, doc);
    const facts = await mediaFactsTx(tx, collectImageFileIds(doc));
    const ok = list.every((image) => (image.alt ?? '').trim() !== '' || locales.every((locale) => (facts.get(image.fileId.toLowerCase())?.alt[locale] ?? '').trim() !== ''));
    return { ok, blocking: true };
  },
};
