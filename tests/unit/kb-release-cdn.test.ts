import { expect, test, vi } from 'vitest';
import { GET } from '@/app/[locale]/(public)/releases/feed.xml/route';
import { purgeUrlsOf } from '@/modules/hdk/core/cdn';
import { EDGE_CACHE_HEADER } from '@/security/csp';

vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }));
vi.mock('@/modules/hdk/api/public', () => ({ publicReleaseFeed: async () => new Response('<rss/>') }));

test('the release queue row purges exactly the nine public URLs', () => {
  const urls = purgeUrlsOf({ kind: 'release', releaseVersion: '6.14.2', articleNumber: null, slug: null, sectionNumber: null, sectionSlug: null }, 'https://hub.example/');
  expect(urls.sort()).toEqual(['en', 'ru', 'uz'].flatMap((locale) => [
    `https://hub.example/${locale}/releases`, `https://hub.example/${locale}/releases/6.14.2`, `https://hub.example/${locale}/releases/feed.xml`,
  ]));
});

test('the RSS handler caches the canonical response and excludes search parameters and router headers', async () => {
  const url = 'https://hub.example/en/releases/feed.xml';
  const ctx = { params: Promise.resolve({ locale: 'en' }) };
  for (const [request, header] of [
    [new Request(url), 'max-age=300'],
    [new Request(`${url}?ref=mail`), 'no-store'],
    [new Request(`${url}?_rsc=123`), 'no-store'],
    [new Request(url, { headers: { 'next-router-prefetch': '1' } }), 'no-store'],
  ] as const) {
    expect((await GET(request, ctx)).headers.get(EDGE_CACHE_HEADER)).toBe(header);
  }
  expect((await GET(new Request(url), { params: Promise.resolve({ locale: 'de' }) })).status).toBe(404);
});

// HDK1 Б7 (решение 0513, ответ владельца 6): llms.txt и llms-full.txt лежат в кеше Cloudflare и несут текст открытых
// статей, поэтому событие статьи сбрасывает и их (ТЗ 18.10 п. 6).
test('HDK1 Б7: строка статьи сбрасывает llms.txt и llms-full.txt, строка раздела нет', () => {
  const article = purgeUrlsOf({ kind: 'article', releaseVersion: null, articleNumber: 12, slug: 'kassa', sectionNumber: null, sectionSlug: null }, 'https://hub.example/');
  expect(article).toContain('https://hub.example/llms.txt');
  expect(article).toContain('https://hub.example/llms-full.txt');
  const section = purgeUrlsOf({ kind: 'section', releaseVersion: null, articleNumber: null, slug: null, sectionNumber: 3, sectionSlug: 'kassa' }, 'https://hub.example/');
  expect(section).not.toContain('https://hub.example/llms-full.txt');
});
