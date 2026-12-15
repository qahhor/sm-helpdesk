import { expect, test, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const { readerLocales } = await import('@/modules/hdk/core/reader');

// HDK1, ответ владельца 2 (решение 0513): английской странице сначала русская копия, потом узбекская; русской и
// узбекской порядок прежний (узбекский, русский, английский без языка страницы).
test('readerLocales: запасные языки по языку страницы', () => {
  expect(readerLocales('en')).toEqual(['en', 'ru', 'uz']);
  expect(readerLocales('ru')).toEqual(['ru', 'uz', 'en']);
  expect(readerLocales('uz')).toEqual(['uz', 'ru', 'en']);
});
