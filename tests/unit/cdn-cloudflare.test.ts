import { afterEach, expect, test } from 'vitest';
import { parseCdnEnv } from '@/env';
import { setLogSinkForTests } from '@/lib/log';
import { CLOUDFLARE_PURGE_BATCH, createCloudflarePurger } from '@/modules/hdc/cdn/cloudflare';
import { createStubPurger } from '@/modules/hdc/cdn/stub';

// Веха K3, задача Г1 (K-T4; план K3, "На что смотреть при проверке", пункт 6): настоящая реализация CdnPurger на
// подставном fetch. Сетевых запросов к Cloudflare в тестах нет (решение владельца 0229, п. 4).

const TOKEN = 'cf-purge-token-0123456789abcdef0123456789';
const ZONE = '023e105f4ecef8ad9ca31a8372d0c353';

type Call = { url: string; init: RequestInit };

function fakeFetch(answers: Array<Response | Error>): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = answers.shift() ?? new Response(JSON.stringify({ success: true, errors: [], messages: [], result: { id: 'x' } }), { status: 200 });
    if (next instanceof Error) throw next;
    return next;
  }) as typeof fetch;
  return { fetch: fetchImpl, calls };
}

const ok = () => new Response(JSON.stringify({ success: true, errors: [], messages: [], result: { id: 'x' } }), { status: 200, headers: { 'content-type': 'application/json' } });
const fail = (status: number) => new Response(JSON.stringify({ success: false, errors: [{ code: 1000, message: `bad ${TOKEN}` }] }), { status, headers: { 'content-type': 'application/json' } });
const urls = (n: number) => Array.from({ length: n }, (_, i) => `https://hub.example.com/ru/kb/a/${i + 1}-statya`);

afterEach(() => setLogSinkForTests(null));

test('sends absolute urls in batches', async () => {
  const fake = fakeFetch([]);
  const purger = createCloudflarePurger({ zoneId: ZONE, apiToken: TOKEN, fetch: fake.fetch });
  const list = urls(CLOUDFLARE_PURGE_BATCH * 2 + 5);
  expect(await purger.purge(list)).toEqual({ ok: true, purged: list.length });
  // Документация Cloudflare (Purge cache, "Single-file purge limits"): до 100 адресов в запросе вне Enterprise.
  expect(CLOUDFLARE_PURGE_BATCH).toBe(100);
  expect(fake.calls).toHaveLength(3);
  for (const call of fake.calls) {
    expect(call.url).toBe(`https://api.cloudflare.com/client/v4/zones/${ZONE}/purge_cache`);
    expect(call.init.method).toBe('POST');
    const headers = new Headers(call.init.headers);
    expect(headers.get('authorization')).toBe(`Bearer ${TOKEN}`);
    expect(headers.get('content-type')).toBe('application/json');
  }
  const sent = fake.calls.map((call) => (JSON.parse(String(call.init.body)) as { files: string[] }).files);
  expect(sent.map((files) => files.length)).toEqual([100, 100, 5]);
  expect(sent.flat()).toEqual(list);
  // Повторы адреса в пачке не отправляются; пустой список не ходит в сеть.
  const again = fakeFetch([]);
  const second = createCloudflarePurger({ zoneId: ZONE, apiToken: TOKEN, fetch: again.fetch });
  expect(await second.purge([list[0]!, list[0]!])).toEqual({ ok: true, purged: 1 });
  expect(await second.purge([])).toEqual({ ok: true, purged: 0 });
  expect(again.calls).toHaveLength(1);
});

test('relative and foreign addresses are refused without a request', async () => {
  const fake = fakeFetch([]);
  const purger = createCloudflarePurger({ zoneId: ZONE, apiToken: TOKEN, fetch: fake.fetch });
  for (const bad of ['/ru/kb', 'ftp://hub.example.com/ru/kb', 'https://user:pass@hub.example.com/ru/kb', 'javascript:alert(1)'])
    expect(await purger.purge([bad]), bad).toEqual({ ok: false, retryable: false, reason: 'invalid_url' });
  expect(fake.calls).toEqual([]);
});

test('429 and 5xx are retryable, 4xx is not', async () => {
  for (const [status, retryable] of [
    [429, true],
    [500, true],
    [502, true],
    [503, true],
    [400, false],
    [401, false],
    [403, false],
  ] as const) {
    const fake = fakeFetch([fail(status)]);
    const result = await createCloudflarePurger({ zoneId: ZONE, apiToken: TOKEN, fetch: fake.fetch }).purge(urls(3));
    expect(result, String(status)).toEqual({ ok: false, retryable, reason: `http_${status}` });
  }
  // Сеть и тайм-аут: временный сбой.
  const down = fakeFetch([new TypeError('fetch failed')]);
  expect(await createCloudflarePurger({ zoneId: ZONE, apiToken: TOKEN, fetch: down.fetch }).purge(urls(1))).toEqual({ ok: false, retryable: true, reason: 'network' });
  // Код 200 с success: false это отказ API, повтор не поможет.
  const refused = fakeFetch([new Response(JSON.stringify({ success: false, errors: [{ code: 1012 }] }), { status: 200 })]);
  expect(await createCloudflarePurger({ zoneId: ZONE, apiToken: TOKEN, fetch: refused.fetch }).purge(urls(1))).toEqual({ ok: false, retryable: false, reason: 'api_refused' });
  // Сбой второй пачки: первая уже ушла, итог всё равно сбой (очередь повторит всю порцию, повтор сброса безвреден).
  const half = fakeFetch([ok(), fail(503)]);
  expect(await createCloudflarePurger({ zoneId: ZONE, apiToken: TOKEN, fetch: half.fetch }).purge(urls(150))).toEqual({ ok: false, retryable: true, reason: 'http_503' });
});

test('token never appears in the error or the log', async () => {
  const log: string[] = [];
  setLogSinkForTests((level, event, fields) => log.push(JSON.stringify({ level, event, fields })));
  const outcomes: string[] = [];
  for (const answer of [fail(403), fail(429), fail(500), new Error(`connect failed with Bearer ${TOKEN}`), new Response('not json', { status: 200 })]) {
    const fake = fakeFetch([answer]);
    outcomes.push(JSON.stringify(await createCloudflarePurger({ zoneId: ZONE, apiToken: TOKEN, fetch: fake.fetch }).purge(urls(2))));
  }
  expect(log.length).toBeGreaterThan(0);
  for (const text of [...outcomes, ...log]) expect(text).not.toContain(TOKEN);
});

test('stub records calls and can be told to fail', async () => {
  const stub = createStubPurger();
  expect(await stub.purge(['https://hub.example.com/ru/kb'])).toEqual({ ok: true, purged: 1 });
  stub.failWith({ retryable: true, reason: 'http_503' });
  expect(await stub.purge(['https://hub.example.com/uz/kb'])).toEqual({ ok: false, retryable: true, reason: 'http_503' });
  stub.failWith(null);
  expect(stub.calls).toEqual([['https://hub.example.com/ru/kb'], ['https://hub.example.com/uz/kb']]);
});

test('zone and token are set as a pair, without them the stub is used', () => {
  expect(parseCdnEnv({})).toEqual({ mode: 'stub' });
  expect(parseCdnEnv({ CLOUDFLARE_ZONE_ID: ZONE, CLOUDFLARE_PURGE_TOKEN: TOKEN })).toEqual({ mode: 'cloudflare', zoneId: ZONE, apiToken: TOKEN });
  expect(() => parseCdnEnv({ CLOUDFLARE_ZONE_ID: ZONE })).toThrow(/CLOUDFLARE_PURGE_TOKEN/);
  expect(() => parseCdnEnv({ CLOUDFLARE_PURGE_TOKEN: TOKEN })).toThrow(/CLOUDFLARE_ZONE_ID/);
  // Идентификатор зоны: 32 шестнадцатеричных знака; иначе адрес API собрался бы из чего угодно.
  expect(() => parseCdnEnv({ CLOUDFLARE_ZONE_ID: '../accounts', CLOUDFLARE_PURGE_TOKEN: TOKEN })).toThrow(/CLOUDFLARE_ZONE_ID/);
  // Текст ошибки окружения не содержит значения токена.
  try {
    parseCdnEnv({ CLOUDFLARE_ZONE_ID: 'bad', CLOUDFLARE_PURGE_TOKEN: TOKEN });
  } catch (error) {
    expect(String(error)).not.toContain(TOKEN);
  }
});
