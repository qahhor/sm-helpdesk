import { expect, test } from 'vitest';
import { directoryQuery, directoryHref, phraseStats, resultPage } from '@/app/[locale]/(agent)/agent/settings/knowledge/view';

const filters = { q: '  #1004  ', state: 'changes', lang: 'uz', space: 'help', verify: '1', after: '1234.43', page: '2' };
const states = ['draft', 'published', 'changes'] as const;

test('решения: поиск и отбор сохраняются при листании, произвольный вид статьи не задаётся', () => {
  const result = directoryQuery({ ...filters, type: 'instruction' }, states, ['help']);
  expect(result.input).toEqual({ type: 'solution', state: 'changes', q: '#1004', spaceCode: 'help', locale: 'uz', needsVerification: true, after: '1234.43' });
  const url = new URL(directoryHref(result, 3), 'http://localhost');
  expect(url.pathname).toBe('/agent/settings/knowledge');
  expect(Object.fromEntries(url.searchParams)).toEqual({ ...filters, q: '#1004', page: '3' });
  expect(directoryHref(result, 1, '55.9')).toContain('after=55.9');
  expect(directoryHref(result, 1, '')).not.toContain('after=');
});

test('повторные параметры и недоступные пространства не попадают в запрос', () => {
  expect(directoryQuery({ q: ['q'], state: 'x', lang: 'de', space: 'other', verify: ['1'], after: 'x' }, states, ['help']).input)
    .toEqual({ type: 'solution' });
  expect(resultPage([1, 2], 10)).toEqual({ page: 1, rows: [1, 2], more: false });
  expect(resultPage([], 0).page).toBe(1);
  const all = Array.from({ length: 21 }, (_, i) => i);
  const pages = [1, 2, 3].map(page => resultPage(all, page));
  expect(pages.flatMap(page => page.rows)).toEqual(all);
  expect(pages.map(page => page.more)).toEqual([true, true, false]);
});

test('фразы: счётчик соответствует серверу, ошибка указывает физическую строку', () => {
  expect(phraseStats('  abc  def\n\nabc def\nxyz', 2, 10)).toEqual({ count: 2, error: 0 });
  expect(phraseStats('abc\n\nabcd', 2, 3).error).toBe(3);
  expect(phraseStats('a\na\nb\nc', 2, 10).error).toBe(4);
});
