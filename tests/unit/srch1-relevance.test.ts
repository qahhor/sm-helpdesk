import { expect, test } from 'vitest';
import { formatRelevance, scoreRelevance, type RelevanceCase } from '../eval/relevance';

const a = { ref: 'a', locale: 'uz', part: 1 } as const;
const b = { ref: 'b', locale: 'ru', part: 0 } as const;
const wrong = { ref: 'other', locale: 'uz', part: 0 } as const;
const row: RelevanceCase = {
  query: 'tovar narxi', locale: 'uz', context: 'client', noSolution: false, acceptable: [a, b], preferred: a, shown: [b, a],
};

test('отдельные знаменатели, первый допустимый ответ, пропуск и четвёртое место дают ноль', () => {
  const negative = { ...row, locale: 'ru', noSolution: true, acceptable: [], preferred: null } as const;
  const scores = scoreRelevance([
    { ...row, count: 3 }, row,
    { ...row, context: 'other', shown: [wrong, a] },
    { ...row, query: 'цена', shown: [wrong, { ...a, part: 2 }, b] },
    { ...row, query: 'narx', shown: [wrong, { ...a, locale: 'ru' }, { ...b, part: 1 }, a] },
    { ...row, query: 'narxlar', shown: [] },
    { ...negative, shown: [wrong] }, { ...negative, query: 'без ответа', shown: [], count: 3 },
  ]);
  expect(scores.unique.all).toMatchObject({ positives: 5, hit1: 1 / 5, preferred1: 0, hit3: 3 / 5, negatives: 2, falseShow: 1 / 2 });
  expect(scores.unique.all.mrr3).toBeCloseTo((1 + 1 / 2 + 1 / 3) / 5);
  expect(scores.attempts.all).toMatchObject({ positives: 8, hit1: 4 / 8, hit3: 6 / 8, negatives: 4, falseShow: 1 / 4 });
  expect(scores.attempts.all.mrr3).toBeCloseTo((4 + 1 / 2 + 1 / 3) / 8);
  expect(scores.unique.ru).toMatchObject({ hit1: null, hit3: null, mrr3: null, falseShow: 0.5 });
  expect(scores.unique.uz.falseShow).toBeNull();
});

test('при смене тройки случай сохраняет вес, каждый повтор входит в среднее по этому случаю', () => {
  const other = { ...row, context: 'other' };
  const negative = { ...row, query: 'без решения', noSolution: true, acceptable: [], preferred: null, shown: [] };
  const secondNegative = { ...negative, query: 'нет статьи' };
  const before = scoreRelevance([{ ...row, count: 4 }, other, { ...negative, count: 4 }, secondNegative]);
  const after = scoreRelevance([
    { ...row, shown: [a, b], count: 2 }, { ...row, shown: [wrong, b] }, { ...row, shown: [] }, other,
    { ...negative, shown: [wrong] }, { ...negative, count: 3 }, secondNegative,
  ]);
  for (const version of [before, after]) {
    expect(version.unique.all).toMatchObject({ positives: 2, negatives: 2 });
    expect(version.attempts.all).toMatchObject({ positives: 5, negatives: 5 });
  }
  expect(after.unique.uz).toMatchObject({ hit1: 3 / 4, preferred1: 1 / 4, hit3: 7 / 8, mrr3: 13 / 16, falseShow: 1 / 8 });
  expect(after.attempts.uz).toMatchObject({ hit1: 3 / 5, preferred1: 2 / 5, hit3: 4 / 5, mrr3: 3.5 / 5, falseShow: 1 / 5 });
});

test('нет автоматического эталона по выдаче, некорректная разметка или частота прерывает отчёт', () => {
  for (const patch of [{ acceptable: null }, { noSolution: null }, { noSolution: true }, { acceptable: [] },
    { preferred: wrong }, { count: 0 }, { count: 1.5 }]) {
    expect(() => scoreRelevance([{ ...row, ...patch } as RelevanceCase])).toThrow();
  }
  expect(() => scoreRelevance([row, { ...row, preferred: b }])).toThrow();
});

test('в отчёт оценки из закрытого набора попадают только агрегаты', () => {
  const lines = formatRelevance([{ query: { id: 'hidden-id', query: 'hidden-query', locale: 'en', expected: 'hidden-ref' }, shown: ['hidden-ref'] }]).join('\n');
  expect(lines).toContain('Hit@1');
  expect(lines).toContain('Hit@3');
  expect(lines).toContain('MRR@3');
  expect(lines).toContain('en');
  expect(lines).not.toContain('hidden');
});
