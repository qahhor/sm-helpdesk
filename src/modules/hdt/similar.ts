// Модуль hdt: общий подсчёт похожих обращений (волна 9, задача 2; FR-AG-05, FR-AGT-03; решения 5 и 6 плана W9).
// Чистые функции без базы: блок "Похожие обращения" на странице обращения сотрудника и инструмент MCP similar_tickets
// ранжируют одинаково. Сначала обращения с той же сигнатурой ошибки, затем того же модуля с общими словами темы.

/** Слово темы: буквы и цифры от стольких знаков. */
const SIMILAR_WORD_MIN = 4;
/** Слово темы для поиска: предел длины из SIMILAR_WORD_MIN, а не повтором числа (HDT2, К26). */
const WORD = new RegExp(`[\\p{L}\\p{N}]{${SIMILAR_WORD_MIN},}`, 'gu');
/** Слов темы не больше стольких (как у инструмента MCP до волны). */
const WORDS_MAX = 50;

/** Слова темы без учёта регистра, от 4 знаков, не больше 50 первых. */
export function titleWords(text: string): Set<string> {
  return new Set((text.toLowerCase().match(WORD) ?? []).slice(0, WORDS_MAX));
}

/**
 * Порядок похожих: строки той же сигнатуры как пришли, затем строки модуля с хотя бы одним общим словом темы, больше
 * общих слов выше, при равенстве порядок строк сохраняется. Строка не повторяется. Не больше max.
 */
export function rankSimilar<T extends { ticketId: string }>(input: { baseTitle: string; bySignature: T[]; byModule: T[]; title: (row: T) => string; max: number }): T[] {
  const target = titleWords(input.baseTitle);
  const seen = new Set(input.bySignature.map((row) => row.ticketId));
  const ranked = input.byModule
    .filter((row) => !seen.has(row.ticketId))
    .map((row) => ({ row, score: [...titleWords(input.title(row))].filter((word) => target.has(word)).length }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.row);
  return [...input.bySignature, ...ranked].slice(0, input.max);
}
