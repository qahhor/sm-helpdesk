import { expect, test } from 'vitest';
import { scoreNoAnswer } from '../eval/kb-no-answer-score';

test('18.15: каждый вопрос без источника получил явный ответ об отсутствии статьи', () => {
  expect(scoreNoAnswer(['no_answer', 'no_answer'])).toEqual({ correct: 2, total: 2, passed: true });
});

test.each(['pending', 'limited', 'bot_check', 'answered'] as const)(
  '18.15: исход %s не засчитывается как отсутствие статьи',
  (outcome) => {
    expect(scoreNoAnswer(['no_answer', outcome])).toEqual({ correct: 1, total: 2, passed: false });
  },
);

test('18.15: пустая выборка не подтверждает 100% верных исходов', () => {
  expect(scoreNoAnswer([])).toEqual({ correct: 0, total: 0, passed: false });
});
