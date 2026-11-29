import 'server-only';
import { collectImageFileIds, type SolutionDoc } from '../../doc-schema';
import { mediaFactsTx } from '../media';
import type { CopyStep } from '../published-copy';

// Шаг копии для читателей (веха K1, задача 4; KB-41; решение 0204, пункт 6 плана K1): изображение без своего описания
// в документе получает описание медиатеки на языке копии. Атрибут alt документа остаётся явной заменой и документам
// этапа 1. Описания нет ни там, ни там: alt пустой (статью для клиентов или публичную такую публикацию закрывает пункт
// готовности readiness-items/media-alt.ts). Шаг идёт после подстановки повторно используемых блоков.

export const mediaAltCopyStep: CopyStep = async (tx, { version, doc }) => {
  const ids = collectImageFileIds(doc);
  if (ids.length === 0) return doc;
  const facts = await mediaFactsTx(tx, ids);
  const fill = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(fill);
    if (node === null || typeof node !== 'object') return node;
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node)) out[key] = fill(value);
    const { type, attrs } = out as {
      type?: unknown;
      attrs?: { fileId?: unknown; alt?: unknown };
    };
    if (type === 'image' && attrs && typeof attrs.fileId === 'string' && (typeof attrs.alt !== 'string' || attrs.alt.trim() === '')) {
      const alt = facts.get(attrs.fileId.toLowerCase())?.alt[version.locale];
      if (alt) out.attrs = { ...attrs, alt };
    }
    return out;
  };
  return { version: 1, blocks: fill(doc.blocks) as SolutionDoc['blocks'] };
};
