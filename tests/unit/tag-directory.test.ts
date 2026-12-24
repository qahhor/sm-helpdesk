import { TAG_COLORS } from '@/modules/hdr/pref';
import { expect, test } from 'vitest';
import { queryFor, readFilters, tagDirectory } from '@/app/[locale]/(agent)/agent/settings/tags/directory';

const tags = [
  { tagId: '1', name: 'Бонус', color: 'green' },
  { tagId: '2', name: 'Оплата', color: 'blue' },
  { tagId: '3', name: 'Оплата картой', color: 'green' },
  { tagId: '4', name: 'Склад', color: 'green' },
] as const;
const counts = new Map([['1', 2], ['2', 7], ['4', 2]]);
const list = (input: Record<string, string>) => tagDirectory([...tags], counts, readFilters(input, TAG_COLORS));

test('поиск, цвет и наличие обращений совместимы, счётчики учитывают поиск и цвет', () => {
  const result = list({ find: 'оплата', color: 'green', usage: 'free' });
  expect(result.rows.map(row => row.name)).toEqual(['Оплата картой']);
  expect(result.counts).toEqual({ all: 1, used: 0, free: 1, fresh: 0 });
  expect(list({ color: 'green', usage: 'used' }).counts).toEqual({ all: 3, used: 2, free: 1, fresh: 0 });
  expect(list({ usage: 'used', find: 'оплата', color: 'green' }).rows).toHaveLength(0);
});

test('новые теги: свой отбор и счётчик, поиск идёт и по описанию (план HDR2, 1.5)', () => {
  const rows = tags.map(tag => ({ ...tag, description: tag.tagId === '4' ? 'Приёмка и остатки' : null }));
  const find = (input: Record<string, string>) => tagDirectory(rows, counts, readFilters(input, TAG_COLORS), new Set(['2', '4']));
  expect(find({ usage: 'fresh' }).rows.map(row => row.tagId)).toEqual(['2', '4']);
  expect(find({}).counts.fresh).toBe(2);
  expect(find({ find: 'остатки' }).rows.map(row => row.tagId)).toEqual(['4']);
});

test('по числу обращений, при равенстве остаётся исходный порядок справочника', () => {
  expect(list({ sort: 'popular' }).rows.map(row => row.tagId)).toEqual(['2', '1', '4', '3']);
  expect(list({}).rows.map(row => row.tagId)).toEqual(['1', '2', '3', '4']);
});

test('из произвольных параметров в адрес возвращается только безопасный отбор', () => {
  expect(queryFor(readFilters({ find: '  а & б   ', usage: 'free', color: 'bad', next: '//example.org', sort: 'new' }, TAG_COLORS)))
    .toBe('?find=%D0%B0+%26+%D0%B1&usage=free');
  expect(queryFor(readFilters({ find: ['a'], usage: 'all' }, TAG_COLORS))).toBe('');
});
