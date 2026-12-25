import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

// План HDK3, Д4: прокси на домене базы. Только открытая зона, без кук, у страницы один короткий адрес.

vi.mock('next-intl/middleware', async () => { const { NextResponse } = await import('next/server'); return { default: () => () => NextResponse.next() }; });
const { proxy } = await import('@/proxy');

beforeEach(() => {
  vi.stubEnv('HUB_URL', 'https://hub.example.com');
  vi.stubEnv('HUB_DOMAIN', 'hub.example.com');
  vi.stubEnv('PUBLIC_INDEXING', 'true');
});
afterEach(() => vi.unstubAllEnvs());

// За Caddy адрес сервера внутренний, узел посетителя стоит в заголовке Host.
const ask = (path: string, host = 'docs.example.com') => proxy(new NextRequest(`http://localhost:3000${path}`, { headers: { host, cookie: '__Host-hub.session_token=x; hub_locale=en', 'accept-language': 'ru' } }));

test('короткий адрес переписан на страницу справки, кука до неё не доходит', async () => {
  const response = await ask('/ru/a/12-kassa?x=1');
  expect(new URL(response.headers.get('x-middleware-rewrite')!).pathname).toBe('/ru/kb/a/12-kassa');
  expect(response.headers.get('x-middleware-override-headers')!.split(',')).not.toContain('cookie');
  expect(response.headers.get('x-middleware-request-x-next-intl-locale')).toBe('ru');
  expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
  expect(response.headers.get('set-cookie')).toBeNull();
});

test('адрес без языка и длинный адрес перенаправляются на тот же домен, а не на внутренний адрес сервера', async () => {
  const root = await ask('/');
  expect([root.status, root.headers.get('location')]).toEqual([307, 'https://docs.example.com/en']);
  const long = await ask('/ru/kb/s/3-sklad?find=a');
  expect([long.status, long.headers.get('location')]).toEqual([308, 'https://docs.example.com/ru/s/3-sklad?find=a']);
  // Язык в адресе с двумя чертами не уводит на другой узел.
  expect((await ask('//evil.com')).headers.get('location') ?? '').not.toMatch(/^https?:\/\/evil/);
});

test('вход, кабинет, рабочее место и виджет на домене ведут на "не найдено"', async () => {
  for (const path of ['/ru/login', '/ru/agent', '/ru/help', '/ru/staff/login', '/ru/embed/site-chat', '/ru/%E0%A4%A'])
    expect(new URL((await ask(path)).headers.get('x-middleware-rewrite')!).pathname, path).toBe('/ru/kb/not-found/not-found');
});

test('на адресе портала прежнее поведение', async () => {
  const response = await ask('/ru/kb/a/12-kassa', 'hub.example.com');
  expect(response.headers.get('x-middleware-rewrite')).toBeNull();
  expect(response.headers.get('location')).toBeNull();
});
