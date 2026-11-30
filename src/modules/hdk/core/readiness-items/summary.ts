import 'server-only';
import { SUMMARY_REQUIRED } from '../../pref';
import { summaryIssue } from '../../summary';
import type { ReadinessItem } from './index';

// Пункт готовности "Коротко" (веха K1, задача 2; KB-61). Пустое поле закрывает публикацию: "Коротко" обязательно
// (решение владельца 0220, пункт 6; константа SUMMARY_REQUIRED). Поле длиннее двух предложений закрывает публикацию
// всегда: такое поле не "коротко". У фрагмента для AI поля нет (KB-28 это K4).

export const summaryItem: ReadinessItem = {
  key: 'summary',
  check: async (_tx, input) => {
    if (input.article.type === 'ai_fragment') return { ok: true, blocking: false };
    const text = (input.summary ?? '').trim();
    if (text === '') return { ok: false, blocking: SUMMARY_REQUIRED };
    return summaryIssue(text) === null ? { ok: true, blocking: false } : { ok: false, blocking: true };
  },
};
