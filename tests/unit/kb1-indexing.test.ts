import { NextRequest, NextResponse } from 'next/server';
import { afterEach, expect, test, vi } from 'vitest';
import { parseEnv } from '@/env';
import { publicIndexingOf } from '@/security/indexing';

// План KB1, решение 9 (KB1-г): стенды не попадают в поисковики. PUBLIC_INDEXING=false: robots.txt закрывает всё и не
// называет карту сайта, каждый ответ страницы несёт X-Robots-Tag: noindex, nofollow. По умолчанию true: продакшн
// забыть включить нельзя, стенды выключают явно (docs/runbooks/launch.md).

vi.mock('next-intl/middleware', () => ({ default: () => (request: NextRequest) => NextResponse.next({ request: { headers: request.headers } }) }));
const env = { HUB_URL: 'https://hub.example.test', PUBLIC_INDEXING: true };
vi.mock('@/env', async (actual) => ({ ...(await actual<typeof import('@/env')>()), getEnv: () => env }));
// Узел запроса (план HDK3, Д5): портал, домен базы или чужой узел без базы.
const portal = { unknown: false, site: null as { code: string } | null, base: 'https://hub.example.test' };
let host = portal;
vi.mock('@/modules/hdk/api/public', () => ({
  publicHost: async () => host,
  absoluteUrl: (base: string, path: string) => base + path,
  discoveryResponse: (body: string, mime: string) => new Response(body, { headers: { 'Content-Type': mime + '; charset=utf-8', 'Cache-Control': 'no-store' } }),
  publicSiteCodes: async () => ['partners'],
  publicSiteSitemapPath: (code: string) => `/sites/${code}/sitemap.xml`,
}));

const { proxy } = await import('@/proxy');
const robots = await import('@/app/(public)/robots.txt/route');

const ok = {
  NODE_ENV: 'test',
  HUB_URL: 'https://hub.example.test',
  HUB_DOMAIN: 'hub.example.test',
  DATABASE_URL_APP: 'postgres://hub_app:app-secret@db:5432/hub',
  DATABASE_URL_AUTH: 'postgres://hub_auth:auth-secret@db:5432/hub',
  BETTER_AUTH_SECRET: 'session-secret-of-at-least-32-chars!',
  ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
};

afterEach(() => {
  delete process.env.PUBLIC_INDEXING;
  env.PUBLIC_INDEXING = true;
});

test('PUBLIC_INDEXING: true by default, "true" and "false" from the string, anything else rejected', () => {
  expect(parseEnv(ok).PUBLIC_INDEXING).toBe(true);
  expect(parseEnv({ ...ok, PUBLIC_INDEXING: 'true' }).PUBLIC_INDEXING).toBe(true);
  expect(parseEnv({ ...ok, PUBLIC_INDEXING: 'false' }).PUBLIC_INDEXING).toBe(false);
  for (const value of ['0', 'no', 'False', '']) expect(() => parseEnv({ ...ok, PUBLIC_INDEXING: value }), value).toThrowError(/PUBLIC_INDEXING/);
  // Прокси читает ту же переменную без всего окружения; неверное значение закрывает индексацию (запуск всё равно
  // остановит проверка окружения).
  expect(publicIndexingOf({})).toBe(true);
  expect(publicIndexingOf({ PUBLIC_INDEXING: 'true' })).toBe(true);
  expect(publicIndexingOf({ PUBLIC_INDEXING: 'false' })).toBe(false);
  expect(publicIndexingOf({ PUBLIC_INDEXING: 'yes' })).toBe(false);
});

test('robots.txt with indexing on: rules and sitemap as before, plus one sitemap per help site (EXT1-4d)', async () => {
  const response = await robots.GET();
  const body = await response.text();
  expect(body).toContain('Allow: /ru/kb');
  expect(body).toContain('Disallow: /api/');
  expect(body).toContain('Sitemap: https://hub.example.test/sitemap.xml');
  expect(body).toContain('Sitemap: https://hub.example.test/sites/partners/sitemap.xml');
  expect(response.headers.get('X-Robots-Tag')).toBeNull();
});

test('robots.txt with indexing off: everything closed, no sitemap', async () => {
  env.PUBLIC_INDEXING = false;
  const response = await robots.GET();
  expect(await response.text()).toBe('User-agent: *\nDisallow: /\n');
  expect(response.headers.get('Content-Type')).toMatch(/^text\/plain/);
  expect(response.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
});

test('proxy: pages get X-Robots-Tag noindex, nofollow only when indexing is off', async () => {
  const paths = ['/ru/kb', '/ru/kb/a/12-ostatok', '/ru/kb/a/12-ostatok/opengraph-image-abc123', '/uz/releases', '/ru/login'];
  for (const path of paths) {
    const response = await proxy(new NextRequest(`http://localhost:3100${path}`));
    expect(response.headers.get('X-Robots-Tag'), path).toBeNull();
  }
  process.env.PUBLIC_INDEXING = 'false';
  for (const path of paths) {
    const response = await proxy(new NextRequest(`http://localhost:3100${path}`));
    expect(response.headers.get('X-Robots-Tag'), path).toBe('noindex, nofollow');
  }
});

test('robots.txt на домене базы: открыт целиком, карта своя; чужой узел: 404', async () => {
  try {
    host = { unknown: false, site: { code: 'partners' }, base: 'https://docs.example.test' };
    expect(await (await robots.GET()).text()).toBe('User-agent: *\nDisallow: /api/\nAllow: /\nSitemap: https://docs.example.test/sitemap.xml\n');
    host = { unknown: true, site: null, base: 'https://nobody.example.test' };
    expect((await robots.GET()).status).toBe(404);
  } finally {
    host = portal;
  }
});
