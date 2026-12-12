// Причины низкой оценки в виджете (план SQ1, решение 0422). Копия CSAT_REASONS модуля обращений: перечень модуля в
// браузер виджета не тянется (бюджет 170 КБ). Совпадение проверяет тест tests/unit/sq1-csat-channels.test.ts.
export const WIDGET_RATE_REASONS = ['slow', 'not_solved', 'unclear', 'other'] as const;
