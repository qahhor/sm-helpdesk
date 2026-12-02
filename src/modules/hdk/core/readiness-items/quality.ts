import 'server-only';
import { qualityReadinessTx } from '../quality';
import type { ReadinessItem } from './index';

// Пункт готовности "проверка качества" (веха K5, поток В, задача 9; KB-10, решение 15 плана K5). Выполнен, когда у
// версии с этим текстом последний отчёт проверки качества готов и в нём нет открытых замечаний к неизменённым блокам.
// Не запускалась, не готова или есть открытые замечания: предупреждение, публикацию пункт не закрывает (решение 15).
// Пустой текст проверять нечего: пункт выполнен. Подпись пункта страница показывает, только пока проверка включена
// настройкой kb.ai_authoring_enabled (иначе предупреждение без возможности его снять).

export const qualityItem: ReadinessItem = {
  key: 'quality',
  check: async (tx, input) => {
    if (input.doc.blocks.length === 0) return { ok: true, blocking: false };
    const ok = await qualityReadinessTx(tx, { articleId: input.article.articleId, title: input.title, summary: input.summary ?? '', doc: input.doc });
    return { ok, blocking: false };
  },
};
