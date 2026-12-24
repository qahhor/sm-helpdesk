import { expect, test } from 'vitest';
import { layoutVariants, nameCodes, searchRank, soundex, typoMatch } from '@/lib/search';

test('классический код отделён от свёртки, совпадение не идентифицирует человека', () => {
  expect(['Robert', 'Rupert', 'Rubin', 'Ashcraft', 'Tymczak', 'Pfister'].map(soundex)).toEqual(['R163','R163','R150','A261','T522','P236']);
  expect(nameCodes('Юсуфов')).toContain('Y211');
  expect(nameCodes('Юсупов')).toContain('Y211');
  expect(nameCodes('123 ID SUP-1042 abc@host.local')).toEqual([]);
  expect(searchRank('Rupert', 'Robert')).toBeNull();
  expect(searchRank('Rupert', 'Robert', 'name')).toBeGreaterThan(searchRank('Robert', 'Robert', 'name')!);
});

test.each([['касса','rfccf'],['накладная','yfrkflyfz'],['invoice','штмщшсу'],['SUP-1042 касса','SUP-1042 rfccf']])('%s, набрано %s', (expected, value) => {
  expect(layoutVariants(value)).toContain(expected);
  expect(searchRank(expected, value)).not.toBeNull();
});

test('поиск слов на разных письменностях и в другом порядке', () => {
  for (const q of ['ўчириш ҳисобот', "hisobot o'chirish", 'xisobot õçiriş']) expect(searchRank('Õçiriş Hisobot', q)).not.toBeNull();
  expect(searchRank('Накладная № 42', 'nakladnaya')).not.toBeNull();
  expect(searchRank('Договор', 'договор потерян')).toBeNull();
  expect(searchRank('счёт', 'счет')).not.toBeNull();
  expect(searchRank('test', '')).toBe(0);
});

test('ограниченные правки и точные реквизиты', () => {
  for (const q of ['invioce', 'invoie', 'invoince', 'invoixe']) expect(typoMatch('invoice', q)).toBe(true);
  expect(typoMatch('invoice', 'invxxce')).toBe(false);
  for (const value of ['SUP-1042', 'v123', '007', 'info@example.com', '12.18', 'https://hub.uz']) expect(layoutVariants(value)).toEqual([]);
  expect(searchRank('SUP-1043', 'SUP-1042')).toBeNull();
  expect(searchRank('Иванов', '%%%')).toBeNull();
  expect(searchRank('user@example.com','usre@example.com','name')).toBeNull();
});
