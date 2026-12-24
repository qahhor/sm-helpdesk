import { expect, test } from 'vitest';
import { filterFields, matchingLines } from '@/lib/list-search';

test('в смешанном запросе Soundex относится только к имени, код и адрес остаются буквальными', () => {
  const rows = [
    { name: 'Robert', role: 'Первая линия', code: 'north', email: 'user@example.invalid' },
    { name: 'Жанна', role: 'Robert', code: 'south', email: 'other@example.invalid' },
  ];
  const search = (q: string) => filterFields(rows, q, row => ({
    name: [row.name], text: [row.role], literal: [row.code, row.email],
  }));
  expect(search('Rupert')).toEqual([rows[0]]);
  expect(search('Rupert линия north')).toEqual([rows[0]]);
  expect(search('Rupert south')).toEqual([]);
  expect(search('nroth')).toEqual([]);
  expect(search('uesr@example.invalid')).toEqual([]);
  expect(search('user@example.invalid')).toEqual([rows[0]]);
});

test('совпадения в несохранённом словаре сохраняют номера и границы строк', () => {
  const text = 'чек\n\nкасса,расчёт\nКасса';
  const lines = matchingLines(text, 'rfccf');
  expect(lines.map(line => line.number)).toEqual([3, 4]);
  expect(lines.map(line => text.slice(line.start, line.end))).toEqual(['касса,расчёт','Касса']);
  expect(matchingLines(text, '')).toEqual([]);
  expect(matchingLines(text, 'касса чек')).toEqual([]);
});
