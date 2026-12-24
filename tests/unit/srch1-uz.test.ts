import { expect, test } from 'vitest';
import { layoutVariants, searchRank, searchRows, SOUND_RANK } from '@/lib/search';
import { foldText } from '@/lib/search-fold';
import { negatives, people, words } from '../fixtures/srch1-uz';

test('каждая десятка полна, у каждого кандидата отдельный ID', () => {
  expect(words).toHaveLength(10);
  expect(negatives).toHaveLength(10);
  expect(new Set(people.map(row => row.id)).size).toBe(people.length);
});

test.each(words)('$id / обе латиницы и физические клавиши в обе стороны', ({ label, legacy, reform, keys }) => {
  for (const variant of [legacy, reform]) {
    expect(foldText(variant)).toBe(foldText(label));
    expect(searchRank(label, variant)).not.toBeNull();
    expect(searchRank(variant, label)).not.toBeNull();
  }
  expect(layoutVariants(keys)).toContain(label);
  expect(layoutVariants(label)).toContain(keys);
  expect(searchRank(label, keys)).not.toBeNull();
  expect(searchRank(label, keys, 'literal')).toBeNull();
});

test('созвучие сохраняет два ID и уступает точному имени в обе стороны', () => {
  for (const [exact, other] of [['Kamol', 'Kumila'], ['Kumila', 'Kamol']] as const) {
    const hits = searchRows(people, exact, row => row.label, 'name');
    expect(hits.map(row => row.label)).toEqual([exact, other]);
    expect(searchRank(other, exact, 'name')).toBe(SOUND_RANK);
    expect(searchRank(other, exact, 'text')).toBeNull();
    expect(searchRank(other, exact, 'literal')).toBeNull();
  }
});

test.each(negatives)('нет ложного кандидата для %s', query => {
  expect(searchRows(people, query, row => row.label, 'name')).toEqual([]);
});

test('в буквальном профиле точный ID выше префикса, цифры и ведущие нули сохраняются', () => {
  const ids = ['UZ-00170', 'UZ-017', 'UZ-0018', 'UZ-0017'];
  expect(searchRows(ids, 'UZ-0017', id => id, 'literal')).toEqual(['UZ-0017', 'UZ-00170']);
});
