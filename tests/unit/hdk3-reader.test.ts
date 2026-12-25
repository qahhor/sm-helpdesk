import { expect, test } from 'vitest';
import { filterReleases, groupReleaseItems, releaseFilterOf } from '@/modules/hdk/release-filter';
import { markParts } from '@/ui/kb/mark-words';

// План HDK3, Г1 и Е2: отбор релизов, группы пунктов и подсветка найденного.

const M = '3fa85f64-5717-4562-b3fc-2c963f66afa6';

test('отбор релизов: вид и модуль вместе, мусор в адресе не отбирает', () => {
  const items = [{ v: 1, kinds: ['new' as const], moduleIds: [M] }, { v: 2, kinds: ['new' as const, 'fixed' as const], moduleIds: [] }];
  const at = (params: object) => filterReleases(items, releaseFilterOf(params)).map((item) => item.v);
  expect(at({})).toEqual([1, 2]);
  expect(at({ kind: 'new' })).toEqual([1, 2]);
  expect(at({ kind: 'fixed' })).toEqual([2]);
  expect(at({ kind: 'new', module: M.toUpperCase() })).toEqual([1]);
  expect(at({ kind: 'x', module: "' or 1" })).toEqual([1, 2]);
  expect(at({ kind: ['new', 'fixed'] })).toEqual([1, 2]);
});

test('пункты группами в постоянном порядке, внутри группы порядок редактора', () => {
  const items = [{ kind: 'fixed' as const, n: 1 }, { kind: 'new' as const, n: 2 }, { kind: 'fixed' as const, n: 3 }];
  expect(groupReleaseItems(items).map((group) => [group.kind, group.items.map((item) => item.n)])).toEqual([['new', [2]], ['fixed', [1, 3]]]);
  expect(groupReleaseItems([])).toEqual([]);
});

test('подсветка: формы слова, "ё", текст не меняется', () => {
  const hits = (text: string, query: string) => markParts(text, query).filter((part) => part.hit).map((part) => part.text);
  expect(hits('Закрытие кассовой смены', 'закрыть смену')).toEqual(['Закрытие', 'смены']);
  expect(hits('Отчёт по остаткам', 'отчет')).toEqual(['Отчёт']);
  expect(hits('Как на складе', 'на')).toEqual([]);
  expect(hits('Касса', 'касаться')).toEqual([]);
  for (const text of ['', '<b>смена</b>', 'смена, смена.']) expect(markParts(text, 'смена').map((part) => part.text).join('')).toBe(text);
});
