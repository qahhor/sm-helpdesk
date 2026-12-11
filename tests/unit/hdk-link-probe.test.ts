import { createServer as createHttpServer, type Server } from 'node:http';
import { createServer as createTcpServer, type AddressInfo } from 'node:net';
import { afterEach, expect, test } from 'vitest';
import { parseLinkCheckEnv } from '@/env';
import { createGuardedLinkProbe, createStubLinkProbe, getLinkProbe, setLinkProbeForTests } from '@/modules/hdk/links';

// Проверка внешних ссылок (веха K5, задача 12; UX-W-19, K-T6; ответ владельца 0245): только через сетевой слой
// src/security/outbound.ts. Адрес проверяется при соединении, внутренние адреса отклоняются, переадресации не
// выполняются, запрос HEAD, срок 5 секунд, один запрос в секунду на узел. Сети в тестах нет: настоящая проба ходит только
// на сервер этого процесса на 127.0.0.1 (локальный режим) или упирается в подменённый ответ DNS.

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  setLinkProbeForTests(null);
  for (const close of closers.splice(0)) await close();
});

async function httpServer(handler: Parameters<typeof createHttpServer>[1]): Promise<{ port: number; methods: string[] }> {
  const methods: string[] = [];
  const server: Server = createHttpServer((req, res) => {
    methods.push(req.method ?? '');
    handler?.(req, res);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  closers.push(() => new Promise((done) => (server.closeAllConnections(), server.close(() => done()))));
  return { port: (server.address() as AddressInfo).port, methods };
}

/** Порт, который считает соединения: соединения к нему быть не должно. */
async function tcpCounter(): Promise<{ port: number; connections: () => number }> {
  let connections = 0;
  const server = createTcpServer((socket) => {
    connections += 1;
    socket.destroy();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  closers.push(() => new Promise((done) => server.close(() => done())));
  return { port: (server.address() as AddressInfo).port, connections: () => connections };
}

const signal = () => new AbortController().signal;

test('внутренние адреса, http и учётная запись в адресе: blocked, соединения нет, DNS спрашивается только про имя', async () => {
  const inner = await tcpCounter();
  const asked: string[] = [];
  const answers: Record<string, string[]> = { 'rebind.smartup.example': ['127.0.0.1'], 'mapped.smartup.example': ['::ffff:127.0.0.1'], 'mixed.smartup.example': ['203.0.113.10', '10.0.0.5'] };
  const probe = createGuardedLinkProbe({ allowLoopback: false, timeoutMs: 2000, perHostIntervalMs: 0, resolve: async (host) => (asked.push(host), answers[host] ?? []) });
  for (const raw of [
    `http://docs.smartup.example:${inner.port}/a`,
    `https://10.0.0.1:${inner.port}/`,
    'https://169.254.169.254/latest/meta-data/',
    `https://rebind.smartup.example:${inner.port}/x`,
    `https://mapped.smartup.example:${inner.port}/x`,
    `https://mixed.smartup.example:${inner.port}/x`,
    `https://user:secret@docs.smartup.example:${inner.port}/x`,
    `https://[::1]:${inner.port}/`,
  ])
    expect(await probe.probe(new URL(raw), { signal: signal() }), raw).toEqual({ state: 'blocked', httpStatus: null, locationHost: null });
  expect(inner.connections()).toBe(0);
  expect(asked.sort()).toEqual(['mapped.smartup.example', 'mixed.smartup.example', 'rebind.smartup.example']);
});

test('ответ 302 на внутренний адрес: redirect с узлом назначения, по нему никто не идёт; запрос HEAD', async () => {
  const target = await httpServer((_req, res) => res.writeHead(200).end('secret'));
  const srv = await httpServer((_req, res) => res.writeHead(302, { location: `http://127.0.0.1:${target.port}/admin` }).end());
  const probe = createGuardedLinkProbe({ allowLoopback: true, timeoutMs: 2000, perHostIntervalMs: 0 });
  expect(await probe.probe(new URL(`http://127.0.0.1:${srv.port}/old`), { signal: signal() })).toEqual({ state: 'redirect', httpStatus: 302, locationHost: '127.0.0.1' });
  expect(target.methods).toEqual([]);
  expect(srv.methods).toEqual(['HEAD']);
});

test('коды ответа: 200 ok, 404 и 410 broken, 405 на HEAD ok, 503 unreachable', async () => {
  const codes: Record<string, number> = { '/ok': 200, '/gone': 410, '/missing': 404, '/nohead': 405, '/down': 503 };
  const srv = await httpServer((req, res) => res.writeHead(codes[req.url ?? ''] ?? 500).end('тело не читается'));
  const probe = createGuardedLinkProbe({ allowLoopback: true, timeoutMs: 2000, perHostIntervalMs: 0 });
  const at = (path: string) => probe.probe(new URL(`http://127.0.0.1:${srv.port}${path}`), { signal: signal() });
  expect(await at('/ok')).toEqual({ state: 'ok', httpStatus: 200, locationHost: null });
  expect(await at('/missing')).toEqual({ state: 'broken', httpStatus: 404, locationHost: null });
  expect(await at('/gone')).toEqual({ state: 'broken', httpStatus: 410, locationHost: null });
  expect(await at('/nohead')).toEqual({ state: 'ok', httpStatus: 405, locationHost: null });
  expect(await at('/down')).toEqual({ state: 'unreachable', httpStatus: 503, locationHost: null });
  expect(new Set(srv.methods)).toEqual(new Set(['HEAD']));
});

test('сервер молчит дольше срока: unreachable; отмена задачи тоже обрывает запрос', async () => {
  const srv = await httpServer(() => undefined);
  const probe = createGuardedLinkProbe({ allowLoopback: true, timeoutMs: 200, perHostIntervalMs: 0 });
  const started = Date.now();
  expect(await probe.probe(new URL(`http://127.0.0.1:${srv.port}/slow`), { signal: signal() })).toEqual({ state: 'unreachable', httpStatus: null, locationHost: null });
  expect(Date.now() - started).toBeLessThan(2000);
  const stop = new AbortController();
  const pending = createGuardedLinkProbe({ allowLoopback: true, timeoutMs: 5000, perHostIntervalMs: 0 }).probe(new URL(`http://127.0.0.1:${srv.port}/slow`), { signal: stop.signal });
  setTimeout(() => stop.abort(), 50);
  expect(await pending).toEqual({ state: 'unreachable', httpStatus: null, locationHost: null });
});

test('не чаще одного запроса за интервал на узел; другой узел не ждёт', async () => {
  const srv = await httpServer((_req, res) => res.writeHead(200).end());
  // Подменные часы (план MR2, пункт Н): раньше тест мерил настоящее время с порогами 590 и 290 мс и под нагрузкой падал.
  let time = 1_000_000;
  const slept: number[] = [];
  const clock = { now: () => time, sleep: async (ms: number) => void (slept.push(ms), (time += ms)) };
  const probe = createGuardedLinkProbe({ allowLoopback: true, timeoutMs: 2000, perHostIntervalMs: 300, clock });
  await probe.probe(new URL(`http://127.0.0.1:${srv.port}/a`), { signal: signal() });
  await probe.probe(new URL(`http://127.0.0.1:${srv.port}/b`), { signal: signal() });
  await probe.probe(new URL(`http://127.0.0.1:${srv.port}/c`), { signal: signal() });
  expect(slept).toEqual([300, 300]);
  await probe.probe(new URL(`http://localhost:${srv.port}/d`), { signal: signal() });
  expect(slept).toEqual([300, 300]);
});

test('KB_LINK_CHECK=external включает настоящую проверку, без переменной проба без сети отвечает skipped; заглушка тестов запоминает адреса и отвечает заданным', async () => {
  expect(parseLinkCheckEnv({})).toEqual({ mode: 'stub' });
  expect(parseLinkCheckEnv({ KB_LINK_CHECK: 'stub' })).toEqual({ mode: 'stub' });
  expect(parseLinkCheckEnv({ KB_LINK_CHECK: 'external' })).toEqual({ mode: 'external' });
  expect(() => parseLinkCheckEnv({ KB_LINK_CHECK: 'on' })).toThrow(/KB_LINK_CHECK/);
  // По умолчанию ни одного соединения и ни одного "работает": ссылка не проверялась (решение 0244, B-I5).
  const fallback = getLinkProbe({});
  expect(await fallback.probe(new URL('https://docs.smartup.uz/a'), { signal: signal() })).toEqual({ state: 'skipped', httpStatus: null, locationHost: null });
  expect(getLinkProbe({ KB_LINK_CHECK: 'external' })).not.toBe(fallback);
  const stub = createStubLinkProbe(new Map([['https://docs.smartup.uz/gone', { state: 'broken' as const, httpStatus: 404, locationHost: null }]]));
  expect(await stub.probe(new URL('https://docs.smartup.uz/gone'), { signal: signal() })).toEqual({ state: 'broken', httpStatus: 404, locationHost: null });
  stub.set('https://docs.smartup.uz/a', { state: 'unreachable', httpStatus: null, locationHost: null });
  expect(await stub.probe(new URL('https://docs.smartup.uz/a'), { signal: signal() })).toMatchObject({ state: 'unreachable' });
  expect(stub.calls).toEqual(['https://docs.smartup.uz/gone', 'https://docs.smartup.uz/a']);
  setLinkProbeForTests(stub);
  expect(getLinkProbe({ KB_LINK_CHECK: 'external' })).toBe(stub);
});
