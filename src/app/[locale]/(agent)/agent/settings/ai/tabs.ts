// Вкладки раздела "AI-помощник" (план U1, решение 8; аудит 08.12.2026, Н-06; решение 0305): одна форма на вкладку и
// одна полоса "Сохранить" внизу вместо семи кнопок сохранения на длинной странице. Вкладка выбирается параметром
// адреса tab и работает без скриптов. Серверные действия после сохранения возвращают на страницу с кодом итога done:
// по нему открывается та вкладка, где сохраняли.

export const AI_TABS = ['general', 'free', 'kbAnswer', 'replyLimits', 'candidates', 'spikes', 'topics', 'models'] as const;
export type AiTab = (typeof AI_TABS)[number];

const TAB_OF_DONE: Record<string, AiTab> = {
  saved: 'general',
  lifted: 'general',
  field_on: 'general',
  free: 'free',
  kb_answer: 'kbAnswer',
  replyLimits: 'replyLimits',
  candidates: 'candidates',
  spikes: 'spikes',
  topics: 'topics',
  models: 'models',
  models_changed: 'models',
};

const isTab = (value: string | undefined): value is AiTab => (AI_TABS as readonly string[]).includes(value ?? '');

/** Открытая вкладка: из адреса, иначе по итогу сохранения, иначе "Основное". */
export function aiTabOf(tab: string | undefined, done: string | undefined): AiTab {
  if (isTab(tab)) return tab;
  return (done && Object.hasOwn(TAB_OF_DONE, done) ? TAB_OF_DONE[done] : undefined) ?? 'general';
}
