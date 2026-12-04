import type { AnswerView, AskResult } from '@/modules/hdk/api/answer';

export function scoreNoAnswer(outcomes: readonly (AnswerView | AskResult)['status'][]) {
  const correct = outcomes.filter((status) => status === 'no_answer').length;
  return { correct, total: outcomes.length, passed: outcomes.length > 0 && correct === outcomes.length };
}
