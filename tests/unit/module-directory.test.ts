import { expect, test } from 'vitest';
import { missingLanguages, moduleDirectory, parentChoices, queryFor, readFilters } from '@/app/[locale]/(agent)/agent/settings/modules/directory';

// Экран "Модули продукта" (план HDR2, 0.1): отбор списка, пометка "нет перевода", допустимые родители.

const row = (code: string, extra: object = {}) => ({ moduleId: code, code, name: { ru: code, uz: code, en: code }, parentId: null, screens: 0, state: 'active' as const, ...extra });
const rows = [
  row('stock', { name: { ru: 'Склад' } }),
  row('sales', { parentId: 'stock', name: { ru: 'Продажи', uz: 'Savdo', en: 'Sales' } }),
  row('old', { state: 'passive', name: { ru: 'Старый' } }),
  row('orders', { parentId: 'sales' }),
];
const list = (query: object) => moduleDirectory(rows, readFilters(query));

test('виды списка со счётом: действующие, скрытые, без перевода среди действующих', () => {
  expect(list({}).counts).toEqual({ active: 3, hidden: 1, untranslated: 1 });
  expect(list({}).rows.map((r) => r.code)).toEqual(['stock', 'sales', 'orders']);
  expect(list({ view: 'hidden' }).rows.map((r) => r.code)).toEqual(['old']);
  expect(list({ view: 'untranslated' }).rows.map((r) => r.code)).toEqual(['stock']);
  expect(list({ view: 'чужое' }).rows).toHaveLength(3);
});

test('поиск по названию на любом языке и по коду, адрес хранит только отличия от умолчания', () => {
  expect(list({ find: 'savdo' }).rows.map((r) => r.code)).toEqual(['sales']);
  expect(list({ find: 'stock' }).rows.map((r) => r.code)).toEqual(['stock']);
  expect(queryFor(readFilters({}))).toBe('');
  expect(queryFor(readFilters({ view: 'hidden', find: 'x' }), { done: 'saved' })).toBe('?view=hidden&find=x&done=saved');
});

test('нет перевода: пустая строка тоже', () => {
  expect(missingLanguages({ ru: 'Склад', uz: ' ' })).toEqual(['uz', 'en']);
  expect(missingLanguages({ ru: 'Склад', uz: 'Ombor', en: 'Stock' })).toEqual([]);
});

test('родителем не предлагаются сам модуль, вложенные в него и скрытые, кроме уже выбранного', () => {
  expect(parentChoices(rows, null).map((r) => r.code)).toEqual(['stock', 'sales', 'orders']);
  expect(parentChoices(rows, rows[1]!).map((r) => r.code)).toEqual(['stock']);
  expect(parentChoices(rows, row('new', { parentId: 'old' })).map((r) => r.code)).toEqual(['stock', 'sales', 'old', 'orders']);
});
