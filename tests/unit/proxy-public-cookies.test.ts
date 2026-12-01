import { NextRequest, NextResponse } from 'next/server';
import { expect, test, vi } from 'vitest';

// Библиотека переводов в среде модульных тестов не загружается; её часть прокси здесь одна: передать приложению
// заголовки запроса такими, какими их оставил прокси (NextResponse.next с request.headers).
vi.mock('next-intl/middleware', () => ({ default: () => (request: NextRequest) => NextResponse.next({ request: { headers: request.headers } }) }));

const { proxy } = await import('@/proxy');

// Веха K3, задача Б1, решение 12 плана: страница открытой зоны не получает куки вовсе. Прокси убирает заголовок cookie
// из запроса, который уходит приложению: даже ошибочный импорт не сделает ответ зависящим от сессии, а значит, в кеш
// Cloudflare не попадёт страница одного человека. Next.js передаёт приложению только заголовки запроса, перечисленные
// прокси в x-middleware-override-headers.

const COOKIE = 'better-auth.session_token=abc.def; hub_theme=dark; hub_locale=uz';

async function forwarded(path: string): Promise<string[]> {
  const response = await proxy(new NextRequest(`http://localhost:3100${path}`, { headers: { cookie: COOKIE } }));
  return (response.headers.get('x-middleware-override-headers') ?? '').split(',').filter(Boolean);
}

test('public zone request reaches the application without the cookie header', async () => {
  for (const path of ['/ru/kb', '/uz/kb/s/3-sklad', '/en/kb/a/12-ostatki', '/ru/kb/a/12-ostatki/files/019ab8c0-0000-7000-8000-0000000000aa', '/ru/kb/old/page', '/ru/legal/privacy']) {
    const names = await forwarded(path);
    expect(names, path).toContain('x-nonce');
    expect(names, path).not.toContain('cookie');
  }
});

test('cabinet and staff pages still receive the cookie header', async () => {
  for (const path of ['/ru/help', '/ru/help/a/12-ostatki', '/ru/settings', '/ru/agent']) expect(await forwarded(path), path).toContain('cookie');
});

test('public zone response sets no cookie even with a session cookie in the request', async () => {
  const response = await proxy(new NextRequest('http://localhost:3100/ru/kb/a/12-ostatki', { headers: { cookie: COOKIE } }));
  expect(response.headers.get('set-cookie')).toBeNull();
});
