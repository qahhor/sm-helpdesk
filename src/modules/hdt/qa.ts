import { QA_CRITERIA, type QaCriterion } from './pref';

// Модуль hdt: расчёт итога проверки по чек-листу (план SQ1, шаг SQ1-5; решение 0425). Ту же формулу держит
// ограничение hdt_qa_reviews_c2 в базе, тест сверяет их.

export type QaPoints = Record<QaCriterion, number>;

/** Итог в процентах: сумма пунктов x 10 (пять пунктов по 0-2 дают 0-100), критическая ошибка обнуляет итог. */
export function qaScore(points: QaPoints, critical: boolean): number {
  if (critical) return 0;
  return QA_CRITERIA.reduce((sum, key) => sum + points[key], 0) * 10;
}

export type QaAgentSummary = {
  count: number;
  /** Средний итог, % (null без проверок). */
  average: number | null;
  critical: number;
  /** Средний балл пункта в процентах от максимума 2. */
  criteria: Record<QaCriterion, number | null>;
};

/** Сводка проверок одного сотрудника. */
export function qaSummary(rows: (QaPoints & { score: number; critical: boolean })[]): QaAgentSummary {
  const count = rows.length;
  const mean = (values: number[]) => (values.length === 0 ? null : Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10);
  const criteria = Object.fromEntries(QA_CRITERIA.map((key) => [key, mean(rows.map((row) => row[key] * 50))])) as Record<QaCriterion, number | null>;
  return { count, average: mean(rows.map((row) => row.score)), critical: rows.filter((row) => row.critical).length, criteria };
}
