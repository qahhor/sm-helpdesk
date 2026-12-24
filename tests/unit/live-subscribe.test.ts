import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { subscribeLive } from '@/ui/realtime/live';

// Общий поток страницы (проверка 07.12.2026): канал по адресу открывает первый подписчик. Подписчик со временем показа
// страницы (since), пришедший вторым, не должен терять изменения между показом и открытием потока.

const URL = '/api/stream?topic=ticket&ticket=SUP-42';
const EARLY = '2026-12-07T06:00:00.000Z';
const LATE = '2026-12-07T06:05:00.000Z';

let opened: string[];
let checks: string[];
let changed: boolean;
let visibility: (() => void) | null;
const doc = { visibilityState: 'visible', addEventListener: (_: string, fn: () => void) => void (visibility = fn), removeEventListener: () => void (visibility = null) };

class FakeSource {
  readyState = 0;
  constructor(url: string) {
    opened.push(url);
  }
  addEventListener(): void {}
  close(): void {}
}

beforeEach(() => {
  opened = [];
  checks = [];
  changed = true;
  visibility = null;
  doc.visibilityState = 'visible';
  vi.stubGlobal('window', { setTimeout, clearTimeout, setInterval, clearInterval });
  vi.stubGlobal('document', doc);
  vi.stubGlobal('EventSource', FakeSource);
  vi.stubGlobal('fetch', async (url: string) => {
    checks.push(url);
    return new Response(JSON.stringify({ changed, at: LATE }), { status: 200 });
  });
});
afterEach(() => vi.unstubAllGlobals());

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test('первый подписчик без since, второй с since: изменения после показа проверяются один раз и приходят второму', async () => {
  const first: string[] = [];
  const second: string[] = [];
  const offFirst = subscribeLive(URL, (s) => first.push(s));
  const offSecond = subscribeLive(URL, (s) => second.push(s), EARLY);
  await settle();
  expect(opened).toEqual([URL]);
  expect(checks).toEqual([`${URL}&check=1&since=${encodeURIComponent(EARLY)}`]);
  expect(second).toEqual(['changed']);
  expect(first).toEqual([]);
  offFirst();
  offSecond();
});

test('изменений после показа нет: второй подписчик сигнала не получает', async () => {
  changed = false;
  const second: string[] = [];
  const offFirst = subscribeLive(URL, () => undefined);
  const offSecond = subscribeLive(URL, (s) => second.push(s), EARLY);
  await settle();
  expect(checks).toHaveLength(1);
  expect(second).toEqual([]);
  offFirst();
  offSecond();
});

test('поток открыт с более ранним since: лишней проверки нет; с более поздним: проверка с ранним since', async () => {
  const offFirst = subscribeLive(URL, () => undefined, EARLY);
  const offSecond = subscribeLive(URL, () => undefined, LATE);
  await settle();
  expect(opened).toEqual([`${URL}&since=${encodeURIComponent(EARLY)}`]);
  expect(checks).toEqual([]);
  offFirst();
  offSecond();

  const offThird = subscribeLive(URL, () => undefined, LATE);
  const offFourth = subscribeLive(URL, () => undefined, EARLY);
  await settle();
  expect(checks).toEqual([`${URL}&check=1&since=${encodeURIComponent(EARLY)}`]);
  offThird();
  offFourth();
});

test('подписчик ушёл до ответа проверки: сигнал ему не приходит', async () => {
  const second: string[] = [];
  const offFirst = subscribeLive(URL, () => undefined);
  const offSecond = subscribeLive(URL, (s) => second.push(s), EARLY);
  offSecond();
  await settle();
  expect(second).toEqual([]);
  offFirst();
});

test('скрытая вкладка: поток ещё не открыт, при показе открывается с самым ранним since без отдельной проверки', async () => {
  doc.visibilityState = 'hidden';
  const offFirst = subscribeLive(URL, () => undefined);
  const offSecond = subscribeLive(URL, () => undefined, LATE);
  const offThird = subscribeLive(URL, () => undefined, EARLY);
  expect(opened).toEqual([]);
  doc.visibilityState = 'visible';
  visibility?.();
  await settle();
  expect(opened).toEqual([`${URL}&since=${encodeURIComponent(EARLY)}`]);
  expect(checks).toEqual([]);
  offFirst();
  offSecond();
  offThird();
});

test('виджет: поток и проверка идут через сессию, при отписке поток отменяется', async () => {
  const seen: Headers[] = [];
  let stream: AbortSignal | null | undefined;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    seen.push(new Headers(init?.headers));
    if (String(url).includes('check=1')) return Response.json({ changed: false, at: LATE });
    stream = init?.signal;
    return new Promise<Response>(resolve => stream?.addEventListener('abort', () => resolve(new Response(null, { status: 503 }))));
  });
  const request = (url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set('authorization', 'Bearer test');
    return fetch(url, { ...init, headers });
  };
  const offFirst = subscribeLive(URL, () => undefined, null, request);
  const offSecond = subscribeLive(URL, () => undefined, EARLY, request);
  await settle();
  expect(seen.map(headers => headers.get('authorization'))).toEqual(['Bearer test', 'Bearer test']);
  expect(seen.map(headers => headers.get('accept'))).toEqual(['text/event-stream', 'application/json']);
  offFirst();
  expect(stream?.aborted).toBe(false);
  offSecond();
  expect(stream?.aborted).toBe(true);
});
