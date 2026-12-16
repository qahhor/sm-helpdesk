// Модуль hda, слой pref: ответы по справке.

import type { AiPurpose } from './calls';

// --- Веха K4, поток В: ответы по справке (решение 14 плана K4, решение ТЗ 81; решение 0236) ---

/** Цели ответа по справке: не входят в суточный предел 300 черновиков и переводов. */
export const AI_KB_PURPOSES: readonly AiPurpose[] = ['kb_answer', 'kb_answer_public'];
/**
 * Месячный предел расходов на ответы посетителям (цель kb_answer_public), долларов. Считается отдельно от общего
 * предела: расход посетителей не выключает помощника в обращениях, и наоборот.
 */
export const AI_KB_PUBLIC_BUDGET_SETTING = 'ai.kb_public_budget_usd';
export const AI_KB_PUBLIC_BUDGET_DEFAULT_USD = 100;
