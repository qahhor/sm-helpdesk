import 'server-only';
import { and, eq } from 'drizzle-orm';
import type { Locale } from '@/i18n/locales';
import { collectImageFileIds, type SolutionDoc } from '../../doc-schema';
import { kbPublished } from '../../schema';
import { mediaFactsTx } from '../media';
import type { CopyStep } from '../published-copy';

// Шаг копии для читателей (веха K1, задача 4; KB-41; решение 0204, пункт 6 плана K1): изображение без своего описания
// в документе получает описание медиатеки на языке копии. Атрибут alt документа остаётся явной заменой и документам
// этапа 1. Описания нет ни там, ни там: alt пустой (статью для клиентов или публичную такую публикацию закрывает пункт
// готовности readiness-items/media-alt.ts). Шаг идёт после подстановки повторно используемых блоков.
//
// Описание фиксируется публикацией версии: пересборка копии той же версией (публикация повторно используемого блока)
// берёт описания из уже опубликованной копии, а не из медиатеки. Иначе правка описания в медиатеке попала бы в копию
// для читателей, в том числе публичную, без новой согласованной версии (решение 0216, находка B2; триггер
// t_hdk_published_content_guard). Копия, которая становится публичной той же версией (первая публичная публикация,
// копии переводов), берёт описания медиатеки: так же собирает её база (решение 0218).

/** Описания изображений действующей копии языка по идентификатору узла, если копия этой же версии. */
async function frozenAltTx(tx: Parameters<CopyStep>[0], articleId: string, locale: Locale, versionId: string): Promise<Map<string, string | null> | null> {
  const [copy] = await tx
    .select({ doc: kbPublished.doc })
    .from(kbPublished)
    .where(and(eq(kbPublished.articleId, articleId), eq(kbPublished.locale, locale), eq(kbPublished.versionId, versionId)))
    .limit(1);
  if (!copy) return null;
  const alts = new Map<string, string | null>();
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (node === null || typeof node !== 'object') return;
    const { type, attrs, content, blocks } = node as { type?: unknown; attrs?: { id?: unknown; alt?: unknown }; content?: unknown; blocks?: unknown };
    if (type === 'image' && attrs && typeof attrs.id === 'string') alts.set(attrs.id, typeof attrs.alt === 'string' ? attrs.alt : null);
    walk(content);
    walk(blocks);
  };
  walk(copy.doc);
  return alts;
}

export const mediaAltCopyStep: CopyStep = async (tx, { article, version, doc }) => {
  const ids = collectImageFileIds(doc);
  if (ids.length === 0) return doc;
  const frozen = version.freshAlt ? null : await frozenAltTx(tx, article.articleId, version.locale, version.versionId);
  const facts = await mediaFactsTx(tx, ids);
  const fill = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(fill);
    if (node === null || typeof node !== 'object') return node;
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node)) out[key] = fill(value);
    const { type, attrs } = out as {
      type?: unknown;
      attrs?: { id?: unknown; fileId?: unknown; alt?: unknown };
    };
    if (type === 'image' && attrs && typeof attrs.fileId === 'string' && (typeof attrs.alt !== 'string' || attrs.alt.trim() === '')) {
      const kept = frozen && typeof attrs.id === 'string' ? frozen.get(attrs.id) : undefined;
      const alt = kept !== undefined ? kept : facts.get(attrs.fileId.toLowerCase())?.alt[version.locale];
      if (alt) out.attrs = { ...attrs, alt };
    }
    return out;
  };
  return { version: 1, blocks: fill(doc.blocks) as SolutionDoc['blocks'] };
};
