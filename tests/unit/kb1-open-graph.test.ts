import { expect, test } from 'vitest';
import { OG_LOCALES, sharePreview } from '@/ui/share/open-graph';

// План KB1, решение 8 (KB1-г): превью ссылки на статью, раздел и главную открытой справки. Картинку даёт файл
// opengraph-image маршрута, поэтому помощник images не задаёт: иначе Next.js не подставил бы картинку файла, а twitter
// берёт её из openGraph сам.

const base = { title: 'Остаток не сходится', url: 'https://hub.example.test/ru/kb/a/12-ostatok', siteName: 'Справка Smartup' };

test('article: open graph with summary, canonical url, locale, type, modified time and section; large twitter card', () => {
  const meta = sharePreview({ ...base, type: 'article', locale: 'ru', description: 'Коротко о сверке', modifiedAt: new Date('2026-12-01T10:00:00Z'), section: 'Склад' });
  expect(meta.openGraph).toEqual({
    type: 'article',
    title: 'Остаток не сходится',
    description: 'Коротко о сверке',
    url: 'https://hub.example.test/ru/kb/a/12-ostatok',
    siteName: 'Справка Smartup',
    locale: 'ru_RU',
    modifiedTime: '2026-12-01T10:00:00.000Z',
    section: 'Склад',
  });
  expect(meta.twitter).toEqual({ card: 'summary_large_image', title: 'Остаток не сходится', description: 'Коротко о сверке' });
  expect(meta.openGraph).not.toHaveProperty('images');
  expect(meta.twitter).not.toHaveProperty('images');
});

test('website: no article fields even when given; empty description is left out', () => {
  const meta = sharePreview({ ...base, type: 'website', locale: 'en', description: '  ', modifiedAt: new Date(), section: 'Склад' });
  expect(meta.openGraph).toEqual({ type: 'website', title: base.title, url: base.url, siteName: base.siteName, locale: 'en_US' });
  expect(meta.twitter).toEqual({ card: 'summary_large_image', title: base.title });
});

test('open graph locale for each portal language', () => {
  expect(OG_LOCALES).toEqual({ ru: 'ru_RU', uz: 'uz_UZ', en: 'en_US' });
  expect(sharePreview({ ...base, type: 'website', locale: 'uz' }).openGraph).toMatchObject({ locale: 'uz_UZ' });
});
