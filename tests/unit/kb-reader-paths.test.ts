import { expect, test } from 'vitest';
import { cabinetPathOf, readerPathInLocale, signInPathOf } from '@/ui/reader/paths';

// Адреса шапки открытой справки (веха K3, задача Б1; решения 14 плана K3 и 0231): переключатель языка и вход с
// возвратом в кабинет. Адрес приходит без языка, как его даёт usePathname портала.

test('language link keeps only the number of an article or a section: slug of another language differs', () => {
  expect(readerPathInLocale('uz', '/kb/a/12-ostatki-sklada')).toBe('/uz/kb/a/12');
  expect(readerPathInLocale('en', '/kb/s/7-sklad')).toBe('/en/kb/s/7');
  expect(readerPathInLocale('ru', '/kb/a/12')).toBe('/ru/kb/a/12');
  // Вложенный адрес статьи (печать, файл) сохраняет хвост.
  expect(readerPathInLocale('uz', '/kb/a/12-ostatki/print')).toBe('/uz/kb/a/12/print');
  expect(readerPathInLocale('en', '/kb')).toBe('/en/kb');
  expect(readerPathInLocale('uz', '/kb/net-takoy')).toBe('/uz/kb/net-takoy');
  expect(readerPathInLocale('ru', '/')).toBe('/ru');
});

test('sign-in returns to the same article or section in the cabinet, anything else to the help home', () => {
  expect(cabinetPathOf('/kb/a/12-ostatki')).toBe('/help/a/12-ostatki');
  expect(cabinetPathOf('/kb/s/7')).toBe('/help/s/7');
  for (const path of ['/kb', '/kb/net-takoy', '/kb/a/0-x', '/kb/a/12-Ostatki', '/kb/a/12-x/print', '/kb/a/12-x/../../agent', '//evil.example'])
    expect(cabinetPathOf(path), path).toBe('/help');
  expect(signInPathOf('uz', '/kb/a/12-ostatki')).toBe(`/uz/login?next=${encodeURIComponent('/uz/help/a/12-ostatki')}`);
  expect(signInPathOf('ru', '/kb')).toBe(`/ru/login?next=${encodeURIComponent('/ru/help')}`);
});
