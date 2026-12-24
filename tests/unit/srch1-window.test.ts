import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { getAppPool } from '@/db/client';
import { createBreaker } from '@/modules/hdc/search/breaker';
import { scopeFor } from '@/modules/hdc/search/scoped-key';
import * as ranking from '@/modules/hdk/ranking';
import { measureWindow, windowBoundary } from '../../scripts/load/srch1-window.mjs';
import { measureSuggestLoad } from '../perf/suggest-load';
import { recordStage } from '../perf/srch1-metrics';
import { profileReader, profileSuggestLoad } from '../perf/srch1-profile';

vi.mock('../integration/helpers/db', () => ({
  pools: { root: { query: async () => ({ rows: [{ active: 0, locks: 0, io: 0, background: 0 }] }) } },
}));
vi.mock('@/db/client', () => {
  const pool = {
    totalCount: 1, idleCount: 1, waitingCount: 0,
    connect: async () => ({ query: async () => { await wait(7); }, release() {} }),
  };
  return { getAppPool: () => pool };
});
vi.mock('@/db/auth-client', () => ({
  getAuthPool: () => ({ totalCount: 1, idleCount: 1, waitingCount: 0, connect: async () => undefined }),
}));

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('PERF_SUGGEST_DETAILS', '1');
  vi.stubEnv('PERF_SUGGEST_SHIFT', '0');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test('профиль разделяет SQL записи пропуска, ранжирование и два результата одного запроса к индексу', async () => {
  const read = profileReader('http://localhost', createBreaker());
  const actor = { type: 'client', orgRole: 'client_user', orgId: crypto.randomUUID(), userId: crypto.randomUUID() } as const;
  const scope = scopeFor(actor, 'solutions', { client: 'a'.repeat(32), staff: 'b'.repeat(32) });
  const transport = vi.fn(async () => Response.json({ results: [
    { found: 0, search_time_ms: 3 }, { found: 0, search_time_ms: 2 },
  ] }));
  vi.stubGlobal('fetch', transport);
  const original = ranking.rankHits;
  const load = profileSuggestLoad(async () => {
    const client = await getAppPool().connect();
    await client.query('insert into "hdk_suggest_misses" values ($1)', ['не для журнала']);
    client.release();
    ranking.rankHits([], { exact: null, locales: ['ru'], moduleId: null });
    await read.searchIds(scope, ['title_ru', 'title_fold'].map(field => ({
      collection: 'solutions', q: 'не для журнала', queryBy: [field], perPage: 10,
    })), { timeoutMs: 100 });
    return { limited: false, items: [] };
  }, 1, false);
  await vi.advanceTimersByTimeAsync(20_000);
  const result = await load;
  expect(transport).toHaveBeenCalledTimes(20);
  expect(result).toMatchObject({ networkTrips: 20 });
  expect(result.boundaries[0]).toMatchObject({ preceding: expect.arrayContaining([expect.objectContaining({
    stages: expect.objectContaining({
      missInsert: 7, rankHits: 0, connectionHeld: 7, typesenseFetch: 0, directServer: 3, foldedServer: 2,
    }),
  })]) });
  expect(JSON.stringify(result)).not.toContain('не для журнала');
  expect(ranking.rankHits).toBe(original);
});

test('граница различает пропуск, опоздавший старт и завершение ровно на отсечке', () => {
  const samples = [
    { i: 0, due: 100, started: 110, finished: 5099, kind: 'useful' },
    { i: 2, due: 2100, started: 2101, finished: 2200, kind: 'useful' },
    { i: 3, due: 3100, started: 3102, finished: 5100, kind: 'error', timeout: true },
    { i: 4, due: 4100, started: 5101, finished: 5111, kind: 'limited' },
    { i: 5, due: 5100, started: 5100, finished: 5101, kind: 'useful' },
  ];
  expect(windowBoundary(samples, 100, 5, 5, 2, true)).toMatchObject({
    skipped: 1, skippedSlots: [1], pending: 2, notStarted: 1, completed: 2,
    crossing: [
      { slot: 3, outcome: 'error', timeout: true, finishedMs: 5000, afterMs: 0 },
      { slot: 4, outcome: 'limited', dueMs: 4000, startedMs: 5001, delayMs: 1001, serviceMs: 10 },
    ],
    preceding: [{ slot: 0, afterMs: -1 }, { slot: 2, afterMs: -2900 }],
  });
  expect(windowBoundary(samples, 100, 5, 5, 2)).not.toHaveProperty('crossing');
});

test('HTTP при пропусках сохраняет номера слотов и исходы всех переходящих запросов', async () => {
  const load = measureWindow({ count: 5, rps: 1, seconds: 5, maxInFlight: 2, details: true }, async (i: number) => {
    await wait(i === 0 ? 5000 : 5100);
    return i === 0 ? { kind: 'error', invalid: true } : { kind: 'useful', empty: true };
  });
  await vi.runAllTimersAsync();
  expect((await load).stats).toMatchObject({
    skipped: 3, useful: 1, usefulInWindow: 0, tail: 2, drainMs: 1100,
    boundaries: [{ skippedSlots: [2, 3, 4], crossing: [
      { slot: 0, outcome: 'error', invalid: true, afterMs: 0 },
      { slot: 1, outcome: 'empty', afterMs: 1100 },
    ] }],
  });
});

test('остаток 1 → 3, вложенные этапы и поздний ответ после 20 с не меняют счёт задним числом', async () => {
  const load = measureSuggestLoad(async i => {
    if (i === 499 || i === 999 || (i >= 747 && i <= 749)) {
      await wait(i === 499 ? 20 : 61);
      recordStage('sql', 8);
      recordStage('connectionHeld', 10);
    }
    if (i === 748) throw new Error('не для журнала');
    return { limited: i === 749, items: [1] };
  }, 50, false);
  await vi.runAllTimersAsync();
  const result = await load;
  expect(result).toMatchObject({
    backlog: [0, 1, 3, 1], windowRps: [49.8, 49.6, 50], errors: 1, limited: 1, useful: 998,
    usefulInWindow: 997, drainMs: 41, pass: false,
    boundaries: [
      { crossing: [] }, { crossing: [{ slot: 499, afterMs: 0 }] },
      { crossing: [
        { slot: 747, caseIndex: 747, dueMs: 14940, outcome: 'useful', afterMs: 1, stages: { sql: 8, connectionHeld: 10 },
          spans: [{ stage: 'sql', fromMs: 53, ms: 8 }, { stage: 'connectionHeld', fromMs: 51, ms: 10 }] },
        { slot: 748, outcome: 'error', afterMs: 21 }, { slot: 749, outcome: 'limited', afterMs: 41 },
      ], preceding: [{ slot: 746 }, { slot: 745 }, { slot: 744 }] },
      { crossing: [{ slot: 999, finishedMs: 20041 }] },
    ],
  });
  expect(JSON.stringify(result)).not.toContain('не для журнала');
});

test('диагностический сдвиг меняет только порядок 1000 случаев и исключает результат из зачёта', async () => {
  vi.stubEnv('PERF_SUGGEST_SHIFT', '7');
  const cases: number[] = [];
  const load = measureSuggestLoad(async i => {
    cases.push(i);
    await wait(21);
    return { limited: false, items: [] };
  }, 50, false);
  await vi.runAllTimersAsync();
  expect(cases).toEqual(Array.from({ length: 1000 }, (_, i) => (i + 7) % 1000));
  expect(await load).toMatchObject({
    pass: false, shift: 7, useful: 1000, networkTrips: 0, windowRps: [50, 50, 50],
    controls: [
      { slot: 740, caseIndex: 747, dueMs: 14800, group: 4, serviceMs: 21 },
      { slot: 741, caseIndex: 748, dueMs: 14820, group: 5, serviceMs: 21 },
      { slot: 742, caseIndex: 749, dueMs: 14840, group: 6, serviceMs: 21 },
    ],
    boundaries: [expect.anything(), expect.anything(),
      { crossing: [{ slot: 749, caseIndex: 756, dueMs: 14980, outcome: 'empty' }] }, expect.anything()],
  });
});

test.each([['0', '1'], ['1', '1000'], ['1', '-1'], ['1', '1.5']])('ошибочные параметры сдвига %s и %s отклоняются до запуска', async (details, shift) => {
  vi.stubEnv('PERF_SUGGEST_DETAILS', details);
  vi.stubEnv('PERF_SUGGEST_SHIFT', shift);
  const call = vi.fn(async () => ({ limited: false, items: [] }));
  const load = measureSuggestLoad(call, 50, false);
  const check = expect(load).rejects.toThrow('PERF_SUGGEST_SHIFT');
  await vi.runAllTimersAsync();
  await check;
  expect(call).not.toHaveBeenCalled();
});
