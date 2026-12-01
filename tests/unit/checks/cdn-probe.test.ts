import { expect, test } from 'vitest';
import { runProbe } from '../../../scripts/checks/cdn-probe.mjs';

// Веха K3, задача Г4: логика пробы кеша Cloudflare снаружи на подставных ответах (сети нет). Настоящий прогон против
// staging за Cloudflare это условие запуска в K8 (решение 0229, п. 4).

type Probe = { status: number; headers: Headers; body: string };

/** Ложный Cloudflare: открытая справка из кеша со второго раза, остальное мимо кеша; поломки включаются флагами. */
function fakeCdn(broken: { cachePrivate?: boolean; cookieOnPublic?: boolean; cache404?: boolean; byCookie?: boolean; cacheVariants?: boolean } = {}) {
  const seen = new Map<string, number>();
  return async (path: string, init: { headers?: Record<string, string> } = {}): Promise<Probe> => {
    const count = (seen.get(path) ?? 0) + 1;
    seen.set(path, count);
    const url = new URL(path, 'https://hub.example.com');
    const publicHelp = /^\/(ru|uz|en)\/kb(\/(?!search).*)?$/.test(url.pathname) && (url.search === '' || broken.cacheVariants === true);
    const missing = /999999999|net-takoy|^\/ru\/kb\/a\/\d+$/.test(url.pathname);
    const status = missing ? (/\/a\/\d+$/.test(url.pathname) && !url.pathname.includes('999') ? 308 : 404) : 200;
    const cached = count > 1 && ((publicHelp && status === 200) || (broken.cachePrivate && !publicHelp) || (broken.cache404 && status !== 200));
    const headers = new Headers({ 'content-type': url.pathname.endsWith('.xml') ? 'application/rss+xml' : 'text/html; charset=utf-8', 'cf-cache-status': cached ? 'HIT' : publicHelp ? 'MISS' : 'DYNAMIC' });
    if (broken.cookieOnPublic && publicHelp) headers.set('set-cookie', 'hub_locale=ru');
    const nonce = `n${count}${Math.random()}`;
    const body = `<script nonce="${nonce}"></script>${path}${broken.byCookie && init.headers?.cookie ? ' вошедший' : ''}`;
    return { status, headers, body };
  };
}

test('a correctly configured zone passes every check', async () => {
  const result = await runProbe(fakeCdn(), { article: '/ru/kb/a/12-ostatki', clientArticle: '/ru/kb/a/999999999-klientskaya' });
  expect(result.lines.filter((line) => line.startsWith('FAIL'))).toEqual([]);
  expect(result.ok).toBe(true);
  expect(result.lines.length).toBeGreaterThan(20);
});

test('cached private pages, cookies, cached 404 and a body that depends on the cookie each fail', async () => {
  for (const [broken, expected] of [
    [{ cachePrivate: true }, '/ru/help: не из кеша'],
    [{ cookieOnPublic: true }, '/ru/kb: кук в ответах нет'],
    [{ cache404: true }, '/ru/kb/a/999999999: не из кеша'],
    [{ byCookie: true }, '/ru/kb: тело одинаково для всех'],
    // Находка B-I1 (решение 0239): запрос данных маршрутизатора и адрес со строкой запроса в кеше, сброс их не снимет.
    [{ cacheVariants: true }, '/ru/kb/a/12-ostatki?_rsc=cdnprobe: не из кеша'],
    [{ cacheVariants: true }, '/ru/kb/a/12-ostatki?utm_source=cdnprobe: не из кеша'],
  ] as const) {
    const result = await runProbe(fakeCdn(broken), { article: '/ru/kb/a/12-ostatki' });
    expect(result.ok, expected).toBe(false);
    expect(result.lines.some((line) => line.startsWith(`FAIL ${expected}`)), expected).toBe(true);
  }
});
