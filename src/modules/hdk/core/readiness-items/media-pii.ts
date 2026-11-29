import 'server-only';
import { collectImageFileIds } from '../../doc-schema';
import { mediaFactsTx } from '../media';
import type { ReadinessItem } from './index';

// Пункт готовности "персональные данные на снимках" (веха K1, задача 8; UX-W-18, K-T10; решение 0208): у статьи для
// клиентов или публичной снимок с находкой (телефон, почта, ИНН, ПИНФЛ на изображении) требует подтверждения при
// публикации, как находки в тексте. Размытая замена находок не имеет; внутренней статье пункт не нужен.

export const mediaPiiItem: ReadinessItem = {
  key: 'mediaPii',
  check: async (tx, { article, doc }) => {
    if (article.audience === 'internal') return { ok: true, blocking: false };
    const ids = collectImageFileIds(doc);
    if (ids.length === 0) return { ok: true, blocking: false };
    const facts = await mediaFactsTx(tx, ids);
    const ok = ids.every((id) => facts.get(id)?.ocrStatus !== 'found');
    return { ok, blocking: false, confirm: true };
  },
};
