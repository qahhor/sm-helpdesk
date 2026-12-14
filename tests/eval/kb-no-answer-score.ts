import type { AnswerView, AskResult } from '@/modules/hdk/api/answer';

/**
 * Вопросы без подходящей статьи (18.15): верно, если ответа нет. Уточнение (решение 0510) тоже верно: читатель видит
 * только заголовки опубликованных статей на выбор, выдуманного ответа в нём нет.
 */
export function scoreNoAnswer(outcomes: readonly (AnswerView | AskResult)['status'][]) {
  const correct = outcomes.filter((status) => status === 'no_answer' || status === 'clarify').length;
  return { correct, total: outcomes.length, passed: outcomes.length > 0 && correct === outcomes.length };
}
