import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { QA_CRITERIA } from '@/modules/hdt/pref';
import { qaScore, qaSummary } from '@/modules/hdt/qa';

// Итог проверки по чек-листу (план SQ1, решение 0425): формула кода совпадает с ограничением базы.

const full = { understood: 2, correct: 2, clarity: 2, tone: 2, process: 2 };

test('итог: сумма пунктов x 10, критическая ошибка обнуляет', () => {
  expect(qaScore(full, false)).toBe(100);
  expect(qaScore({ ...full, clarity: 1, process: 0 }, false)).toBe(70);
  expect(qaScore(full, true)).toBe(0);
});

test('сводка: средний итог, критические и пункты в процентах от наибольшего балла', () => {
  const rows = [
    { ...full, score: 100, critical: false },
    { ...full, tone: 1, score: 0, critical: true },
  ];
  expect(qaSummary(rows)).toEqual({ count: 2, average: 50, critical: 1, criteria: { understood: 100, correct: 100, clarity: 100, tone: 75, process: 100 } });
  expect(qaSummary([]).average).toBeNull();
});

test('пункты чек-листа совпадают с колонками и формулой миграции 0374', () => {
  const sql = readFileSync('drizzle/0374_hdt_qa_reviews.sql', 'utf8');
  for (const key of QA_CRITERIA) expect(sql).toMatch(new RegExp(`\\b${key}\\s+smallint\\s+NOT NULL`));
  expect(sql).toContain(`(${QA_CRITERIA.join(' + ')}) * 10`);
});
