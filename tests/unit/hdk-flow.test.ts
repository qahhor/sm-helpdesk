import { expect, test } from 'vitest';
import { canTransition, directPublish, FLOW_TRANSITIONS, transitionOf } from '@/modules/hdk/flow';
import { VERSION_STATES, WORKING_STATES } from '@/modules/hdk/pref';

// Веха K2, задача 1: таблица переходов состояния версии (ТЗ 18.7, строки 4321-4334). Ту же таблицу держит триггер
// базы app.hdk_article_versions_guard() (kb-version-states.test.ts); здесь чистые данные для экранов и кода.

/** Таблица 18.7 как её читает человек: из, в, наименьший уровень (system: только система). */
const TABLE_18_7: [string, string, number | 'system'][] = [
  ['draft', 'in_review', 2],
  ['in_review', 'draft', 3],
  ['in_review', 'approved', 3],
  ['approved', 'published', 4],
  ['approved', 'scheduled', 4],
  ['scheduled', 'published', 'system'],
  ['scheduled', 'approved', 4],
  ['approved', 'draft', 2],
  ['published', 'superseded', 4],
  ['draft', 'published', 4],
  ['draft', 'rejected', 2],
  ['in_review', 'rejected', 5],
  ['approved', 'rejected', 5],
  ['scheduled', 'rejected', 5],
];

test('version has the seven states of 18.8 and three working ones', () => {
  expect([...VERSION_STATES].sort()).toEqual(['approved', 'draft', 'in_review', 'published', 'rejected', 'scheduled', 'superseded']);
  expect([...WORKING_STATES]).toEqual(['draft', 'in_review', 'approved']);
});

test('every transition of 18.7 is allowed for its level and no other', () => {
  expect(FLOW_TRANSITIONS.map((t) => [t.from, t.to, t.level])).toEqual(TABLE_18_7);
  for (const from of VERSION_STATES)
    for (const to of VERSION_STATES) {
      if (from === to) continue;
      const row = TABLE_18_7.find(([f, t]) => f === from && t === to);
      for (let level = 0; level <= 5; level++) {
        const expected = row !== undefined && row[2] !== 'system' && level >= row[2];
        expect(canTransition(from, to, { type: 'staff', level }, { direct: true }), `${from} -> ${to} уровнем ${level}`).toBe(expected);
      }
      // Система делает любой переход таблицы и ни одного сверх неё.
      expect(canTransition(from, to, { type: 'system' }), `${from} -> ${to} системой`).toBe(row !== undefined);
      expect(transitionOf(from, to) !== null).toBe(row !== undefined);
    }
});

test('draft to published only for urgent, translation or one-step self publish', () => {
  const publisher = { type: 'staff', level: 4 } as const;
  expect(canTransition('draft', 'published', publisher, { direct: false })).toBe(false);
  expect(canTransition('draft', 'published', publisher, { direct: true })).toBe(true);
  const oneStepSelf = { steps: 1, self_publish: true };
  const helpTwoSteps = { steps: 2, self_publish: false };
  const base = { isTranslation: false, isUrgent: false, hasPublished: false };
  expect(directPublish({ ...base, policy: oneStepSelf })).toBe(true);
  expect(directPublish({ ...base, policy: helpTwoSteps })).toBe(false);
  expect(directPublish({ ...base, policy: { steps: 1, self_publish: false } })).toBe(false);
  expect(directPublish({ ...base, policy: { steps: 2, self_publish: true } })).toBe(false);
  // Перевод (18.7, строка 4336): второй человек не нужен в любом пространстве.
  expect(directPublish({ ...base, isTranslation: true, policy: helpTwoSteps })).toBe(true);
  // Срочная правка (KB-44) только поверх уже опубликованной версии языка: первая публикация срочной не бывает.
  expect(directPublish({ ...base, isUrgent: true, policy: helpTwoSteps })).toBe(false);
  expect(directPublish({ ...base, isUrgent: true, hasPublished: true, policy: helpTwoSteps })).toBe(true);
});

test('scheduled to published only for the system', () => {
  for (let level = 0; level <= 5; level++) expect(canTransition('scheduled', 'published', { type: 'staff', level }, { direct: true })).toBe(false);
  expect(canTransition('scheduled', 'published', { type: 'system' })).toBe(true);
});
