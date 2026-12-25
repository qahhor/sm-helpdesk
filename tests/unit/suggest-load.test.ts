import { channel } from 'node:diagnostics_channel';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Tx } from '@/db/client';
import * as client from '@/db/client';
import * as db from '@/db/with-actor';
import { selectClientSuggestions, suggestForClient, suggestForWidget } from '@/modules/hdk/api/suggest';
import * as signatures from '@/modules/hdk/api/signature-text';
import * as embeddings from '@/modules/hdk/embeddings';
import * as search from '@/modules/hdk/core/search';
import * as words from '@/modules/hdk/core/word-search';
import type { SearchHit } from '@/modules/hdk/core/search';
import { createBreaker } from '@/modules/hdc/search/breaker';
import { compareSuggestions, measureSuggestLoad, measureSuggestWarmup } from '../perf/suggest-load';
import { recordBatch, recordSql, recordStage } from '../perf/srch1-metrics';
import { profileSuggestLoad } from '../perf/srch1-profile';

vi.mock('../integration/helpers/db', () => ({
  pools: { root: { query: async () => ({ rows: [{ active: 1, locks: 1, io: 0, background: 0, lock_pids: [45123] }] }) } },
}));
vi.mock('@/db/auth-client', () => ({
  getAuthPool: () => ({ totalCount: 1, idleCount: 1, waitingCount: 0, connect: async () => undefined }),
}));

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

test('сигнатура, вектор и слова стартуют независимо, SQL отбора ждёт всех троих', async () => {
  const actor = { type: 'client', orgRole: 'client_user', userId: crypto.randomUUID(), orgId: crypto.randomUUID() } as const;
  const events: [string, number][] = [];
  const mark = (name: string) => { events.push([name, performance.now()]); };
  vi.spyOn(signatures, 'resolveErrorSignature').mockImplementation(async () => {
    mark('signature');
    await delay(20);
    return null;
  });
  vi.spyOn(embeddings, 'getEmbedder').mockReturnValue({ name: 'stub', dimensions: 1, embed: async () => {
    mark('vector');
    await delay(30);
    return [[1]];
  } });
  vi.spyOn(words, 'typesenseWords').mockImplementation(async () => { mark('index'); await delay(10); return []; });
  vi.spyOn(db, 'withActor').mockImplementation((_, run) => { mark('transaction'); return run({} as Tx); });
  vi.spyOn(search, 'hybridSearchTx').mockImplementation(async () => { mark('hybrid'); return []; });
  const pending = selectClientSuggestions(actor, { text: 'акт сверки', locale: 'ru', moduleId: null });
  await vi.runAllTimersAsync();
  expect(await pending).toEqual({ items: [], signature: null, mode: 'hybrid' });
  expect(events).toEqual([['signature', 0], ['vector', 0], ['index', 0], ['transaction', 30], ['hybrid', 30]]);
});

test.each(['', 'код'])('сигнатура для "%s" остаётся доступна без вектора и индекса', async text => {
  const actor = { type: 'client', orgRole: 'client_user', userId: crypto.randomUUID(), orgId: crypto.randomUUID() } as const;
  const index = vi.spyOn(words, 'typesenseWords');
  const vector = vi.spyOn(embeddings, 'getEmbedder');
  vi.spyOn(signatures, 'resolveErrorSignature').mockResolvedValue({ signature: 'exact', code: '', message: '', raw: '' });
  const tx = { select: () => ({ from: () => ({ where: () => ({ limit: async () => [] }) }) }) } as unknown as Tx;
  const transaction = vi.spyOn(db, 'withActor').mockImplementation((_, run) => run(tx));
  expect(await selectClientSuggestions(actor, { text, errorCode: '101', locale: 'ru', moduleId: null }))
    .toEqual({ items: [], signature: 'exact', mode: 'words' });
  expect(transaction).toHaveBeenCalledTimes(1);
  expect(vector).not.toHaveBeenCalled();
  expect(index).not.toHaveBeenCalled();
});

test('подсказки считают потери по переводам, даже если Typesense вернул несколько частей статьи', () => {
  const hit: SearchHit = {
    articleId: 'первая', number: 1, title: '', slug: '', audience: 'clients', locale: 'ru', type: 'solution',
    allWords: false, lists: 1, distance: null, rrf: 0.01, moduleId: null, part: 2, heading: null, blockIds: [],
  };
  const words = [
    { refId: 'первая', locale: 'ru', part: 1, allWords: false },
    { refId: 'первая', locale: 'ru', part: 2, allWords: false },
    { refId: 'первая', locale: 'uz', part: 1, allWords: false },
    { refId: 'первая', locale: 'uz', part: 2, allWords: false },
    { refId: 'вторая', locale: 'ru', part: 2, allWords: false },
  ] as const;
  const other = { ...hit, articleId: 'вторая', number: 2 };
  const uz = { ...hit, locale: 'uz' as const, distance: 0.2 };
  // Векторное совпадение на uz не подтверждает прохождение словесного списка.
  expect(compareSuggestions(['ru', 'uz'], [], [hit, uz, other], words))
    .toMatchObject({ tsWords: 5, tsTranslations: 3, dropped: 1 });
  expect(compareSuggestions(['ru', 'uz'], [], [hit, { ...uz, lists: 2 }, other], words))
    .toMatchObject({ tsWords: 5, tsTranslations: 3, dropped: 0 });
  expect(compareSuggestions(['ru', 'uz'], [], [], words))
    .toMatchObject({ tsWords: 5, tsTranslations: 3, dropped: 3, tsFiltered: 1 });
});

test('разбор пустых подсказок различает потерю другого перевода, фильтр и порог уверенности', () => {
  const hit: SearchHit = {
    articleId: 'секрет', number: 7, title: 'секрет', slug: '', audience: 'clients', locale: 'ru', type: 'solution',
    allWords: false, lists: 2, distance: null, rrf: 0.03, moduleId: null, part: 0, heading: null, blockIds: [],
  };
  const word = { refId: hit.articleId, locale: hit.locale, allWords: false, part: 0 };
  const report = compareSuggestions(['uz', 'ru', 'en'], [hit], [{ ...hit, lists: 1 }], [word]);
  expect(report).toMatchObject({ sqlOnly: 1, tsOnly: 0, sqlLexicalPair: 1, retained: 1, tsBelowThreshold: 1, dropped: 0 });
  expect(JSON.stringify(report)).not.toContain('секрет');
  expect(compareSuggestions(['ru'], [hit], [], [word])).toMatchObject({
    sqlOnly: 1, tsFiltered: 1, tsBelowThreshold: 0, dropped: 1, retained: 0,
  });
  expect(compareSuggestions(['ru', 'uz'], [hit], [{ ...hit, locale: 'uz', lists: 1 }], [{ ...word, locale: 'uz' }]))
    .toMatchObject({ otherLocale: 1, retained: 0, dropped: 0 });
  expect(compareSuggestions(['ru'], [], [{ ...hit, lists: 1, allWords: true }], [{ ...word, allWords: true }]))
    .toMatchObject({ sqlOnly: 0, tsOnly: 1, tsAllWords: 1, tsBelowThreshold: 0 });
  // Остаток одной смысловой ветви не подтверждает, что проверку прошла строка слов.
  expect(compareSuggestions(['ru'], [hit], [{ ...hit, lists: 1, distance: 0.4 }], [word]))
    .toMatchObject({ dropped: 1, tsBelowThreshold: 1 });
  // Часть кандидатов уже прошла бы отбор и без пары "слова и триграммы".
  expect(compareSuggestions(['ru'], [hit, { ...hit, articleId: 'другое', allWords: true }], [], []))
    .toMatchObject({ sqlOnly: 1, sqlLexicalPair: 0 });
});

test.each([['портал', suggestForClient], ['виджет', suggestForWidget]] as const)('%s: профиль разделяет оба лимита в одной транзакции без передачи данных запроса', async (_, suggest) => {
  const signature = vi.spyOn(signatures, 'resolveErrorSignature');
  const index = vi.spyOn(words, 'typesenseWords');
  const vector = vi.spyOn(embeddings, 'getEmbedder');
  const events: unknown[] = [];
  const sink = (event: unknown) => { events.push(event); };
  const stages = channel('hdk.suggest.stage');
  const execute = vi.fn(async () => {
    vi.advanceTimersByTime(10);
    const at = new Date().toISOString();
    return { rows: [{ user_hits: 1, org_hits: 601, window_on: at, org_at: at, user_ms: 3, org_ms: 7 }] };
  });
  const tx = { execute } as unknown as Tx;
  const transaction = vi.spyOn(db, 'withActor').mockImplementation((actor, run) => {
    expect(actor).toEqual({ type: 'system', job: 'rate-limit', wide: 'portal' });
    vi.advanceTimersByTime(2);
    return run(tx);
  });
  stages.subscribe(sink);
  try {
    const actor = { type: 'client', orgRole: 'client_user', userId: crypto.randomUUID(), orgId: crypto.randomUUID() } as const;
    const result = await suggest({ actor }, { text: 'данные не для журнала', locale: 'ru', sessionId: crypto.randomUUID() });
    expect(result).toEqual({ limited: true, items: [] });
    expect(signature).not.toHaveBeenCalled();
    expect(index).not.toHaveBeenCalled();
    expect(vector).not.toHaveBeenCalled();
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(events).toEqual([{ stage: 'perUser', ms: 3 }, { stage: 'perOrg', ms: 7 }, { stage: 'rateLimits', ms: 12 }]);
  } finally {
    stages.unsubscribe(sink);
    transaction.mockRestore();
  }
});

test.each([false, true, 'fallback'] as const)('подсказка %s: отказ и ограничение не дают двух полезных ответов', async indexed => {
  const result = measureSuggestLoad(async i => {
    if (indexed) recordBatch('solutions', indexed === true
      ? { kind: 'ids', results: [] }
      : { kind: 'fallback', reason: 'breaker_open' });
    if (i === 5) throw new Error('данные не для журнала');
    return { limited: i === 6, items: i < 8 ? [] : ['данные не для журнала'] };
  }, 50, indexed);
  await vi.runAllTimersAsync();
  const report = await result;
  expect(report).toMatchObject({ count: 1000, useful: 998, errors: 1, limited: 1, empty: 6,
    indexed: indexed ? 1000 : 0, usefulInWindow: 998, pass: false });
  expect(JSON.stringify(report)).not.toContain('данные не для журнала');
});

test('диагностика отката различает отказ индекса, ожидание ответа и открытый выключатель', async () => {
  const result = measureSuggestLoad(async i => {
    const reason = i === 1 ? 'timeout' : i === 2 ? 'http_503' : i === 3 ? 'invalid_response' : 'breaker_open';
    if (i === 1) recordStage('typesenseFetch', 140);
    recordBatch('solutions', { kind: 'fallback', reason });
    recordStage('hybridSearchTx', 9);
    return { limited: false, items: [] };
  }, 10, 'fallback');
  await vi.runAllTimersAsync();
  const report = await result;
  expect(report).toMatchObject({ indexFailures: 200, mode: 'fallback',
    indexReasons: { timeout: 1, http_503: 1, invalid_response: 1, breaker_open: 197 },
    indexIncidents: [
      { dueMs: 100, startedMs: 100, reason: 'timeout', stages: { typesenseFetch: 140, hybridSearchTx: 9 } },
      { dueMs: 200, reason: 'http_503' }, { dueMs: 300, reason: 'invalid_response' },
    ],
  });
});

test.each(['ok', 'closed', 'timeout', 'order'])('прогрев отказа проверяет причины по порядку и состояние выключателя: %s', async mode => {
  const breaker = createBreaker();
  const report = await measureSuggestWarmup(async i => {
    const open = mode === 'order' ? i === 4 || i > 5 : i >= 5;
    if (mode !== 'closed' && i < 5) breaker.failure();
    const reason = mode === 'timeout' && i === 0 ? 'timeout' : open ? 'breaker_open' : 'unreachable';
    recordBatch('solutions', { kind: 'fallback', reason });
  }, breaker);
  expect(report.count).toBe(16);
  expect(report.diagnostic?.pass).toBe(mode === 'ok');
  if (mode === 'ok') {
    const attempts = report.diagnostic!.attempts;
    expect(attempts.map(a => a.reason)).toEqual([...Array(5).fill('unreachable'), ...Array(11).fill('breaker_open')]);
    expect(attempts.map(a => a.state.open)).toEqual([...Array(4).fill(false), ...Array(12).fill(true)]);
  }
});

test('таймер для 10000 мс проснулся на 9999 мс, но вызов не восполняет пропуск прошлого окна', async () => {
  const timer = globalThis.setTimeout;
  let wokeEarly = false;
  let started = -1;
  vi.stubGlobal('setTimeout', (run: () => void, ms: number) => ms === 10_000
    ? timer(() => { wokeEarly = true; run(); }, 9999)
    : timer(run, ms));
  try {
    const result = measureSuggestLoad(async i => {
      if (i === 499) await delay(20);
      if (i === 500) started = performance.now();
      return { limited: false, items: [] };
    }, 50, false);
    await vi.runAllTimersAsync();
    const report = await result;
    expect(wokeEarly).toBe(true);
    expect(started).toBe(10_000);
    expect(report.boundaries[1]).toMatchObject({ earlyStarts: 0, started: 500, completed: 499 });
    expect(report.windowRps).toEqual([49.8, 50.2, 50]);
    expect(report.pass).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});

test('постоянное время обслуживания допускает остаток от последних запусков', async () => {
  const result = measureSuggestLoad(async () => {
    await delay(45);
    return { limited: false, items: [] };
  }, 50, false);
  await vi.runAllTimersAsync();
  expect(await result).toMatchObject({ count: 1000, useful: 1000, empty: 1000, p95: 45,
    peak: 3, tail: 2, drainMs: 25, usefulInWindow: 998, steadyRps: 50, windowRps: [50, 50, 50], pass: true });
});

test.each([19, 20])('завершение в 9980 + %i мс попадает строго в своё окно', async ms => {
  const result = measureSuggestLoad(async i => {
    if (i === 499) await delay(ms);
    return { limited: false, items: [] };
  }, 50, false);
  await vi.runAllTimersAsync();
  const report = await result;
  expect(report.windowRps.map(rate => rate * 5)).toEqual(ms === 19 ? [250, 250, 250] : [249, 251, 250]);
  expect(report.pass).toBe(ms === 19);
});

test('граница окна показывает опоздавший вызов и его этапы, без времени соседних вызовов', async () => {
  const result = measureSuggestLoad(async i => {
    await delay(i === 499 ? 25 : 1);
    recordStage('poolWait', 0.5);
    recordStage('poolWait', 0.5);
    recordStage('hybridSearchTx', i === 499 ? 17 : 0);
    return { limited: false, items: [] };
  }, 50, false);
  await vi.runAllTimersAsync();
  const report = await result;
  expect(report).toMatchObject({ backlog: [0, 1, 0, 0], windowRps: [49.8, 50.2, 50], pass: false,
    boundaries: [{ pending: 0 }, { second: 10, planned: 500, started: 500, completed: 499, useful: 499, pending: 1, notStarted: 0,
      oldest: { dueMs: 9980, startedMs: 9980, finishedMs: 10005, delayMs: 0, serviceMs: 25, afterMs: 5, stages: { poolWait: 1, hybridSearchTx: 17 } },
    }, { pending: 0 }, { pending: 0 }] });
});

test('рост очереди не скрывается за быстрым p95', async () => {
  const result = measureSuggestLoad(async i => {
    await delay(i > 490 ? 400 : 1);
    return { limited: false, items: [1] };
  }, 25, false);
  await vi.runAllTimersAsync();
  expect(await result).toMatchObject({ count: 500, p95: 1, tail: 9, drainMs: 360, pass: false });
});

test('повторная выдача одного клиента, SQL и ожидание блокировки привязаны к своей границе', async () => {
  vi.stubEnv('PERF_SUGGEST_DETAILS', '1');
  const connection = {
    processID: 45123,
    async query(sql: string) { expect(sql).toBe('select 1'); await delay(300); },
    release() {},
  };
  const pool = { totalCount: 1, idleCount: 0, waitingCount: 0, connect: async () => { await delay(20); return connection; } };
  vi.spyOn(client, 'getAppPool').mockReturnValue(pool as unknown as ReturnType<typeof client.getAppPool>);
  const load = profileSuggestLoad(async i => {
    if (i === 4) {
      await delay(400);
      for (let j = 0; j < 2; j++) {
        const c = await pool.connect();
        await c.query('select 1');
        c.release();
      }
      channel('hdk.suggest.stage').publish({ stage: 'perOrg', ms: 15 });
      recordStage('noteSuggestOutcome', 320);
    }
    return { limited: false, items: i === 4 ? [] : [1] };
  }, 1, false);
  await vi.advanceTimersByTimeAsync(20_000);
  const report = await load;
  expect(report).toMatchObject({ byOutcome: {
    shown: { service: { count: 19, p95: 0 } },
    empty: { service: { count: 1, p95: 1040 }, poolWait: { p95: 40 }, connectionHeld: { p95: 600 }, outcome: { p95: 320 },
      withInsert: null, withoutInsert: { count: 1, p95: 320 } },
  } });
  expect(report.boundaries[0]).toMatchObject({ crossing: [{
    slot: 4, startedMs: 4000, finishedMs: 5040, serviceMs: 1040, stages: { perOrg: 15 },
    spans: [
      { stage: 'poolWait', connection: 1, fromMs: 400, ms: 20 },
      { stage: 'sql', connection: 1, fromMs: 420, ms: 300 },
      { stage: 'connectionHeld', connection: 1, fromMs: 420, ms: 300 },
      { stage: 'poolWait', connection: 2, fromMs: 720, ms: 20 },
      { stage: 'sql', connection: 2, fromMs: 740, ms: 300 },
      { stage: 'connectionHeld', connection: 2, fromMs: 740, ms: 300 },
      { stage: 'noteSuggestOutcome', fromMs: 720, ms: 320 },
    ],
    timeline: {
      coveredMs: 640, beforeMs: 600, afterMs: 40, active: ['sql', 'connectionHeld', 'noteSuggestOutcome'],
      connections: [
        { pool: 'app', connection: 1, requestedMs: 4400, grantedMs: 4420, releasedMs: 4720 },
        { pool: 'app', connection: 2, requestedMs: 4720, grantedMs: 4740, releasedMs: 5040 },
      ],
    },
  }] });
  expect(report).toMatchObject({ observations: expect.arrayContaining([
    expect.objectContaining({ cpuFromMs: 4250, cpuToMs: 4500, fromMs: 4500, waits: [{ connection: 1, pool: 'app', type: 'Lock' }] }),
    expect.objectContaining({ fromMs: 5000, waits: [{ connection: 2, pool: 'app', type: 'Lock' }] }),
  ]) });
  expect(JSON.stringify(report)).not.toContain('45123');
});

test('две проверки сессии без вставки отличаются от попытки записи промаха', async () => {
  vi.stubEnv('PERF_SUGGEST_DETAILS', '1');
  const connection = { processID: 77, async query() {}, release() {} };
  const pool = { totalCount: 1, idleCount: 0, waitingCount: 0, connect: async () => connection };
  vi.spyOn(client, 'getAppPool').mockReturnValue(pool as unknown as ReturnType<typeof client.getAppPool>);
  const load = profileSuggestLoad(async i => {
    const c = await pool.connect() as { query: (text: string) => Promise<void>; release(): void };
    await c.query('with changed as (update hdk_suggest_misses set ... )');
    await c.query('update "hdk_suggest_misses" set ...');
    if (i === 0) await c.query('insert into "hdk_suggest_misses" ...');
    c.release();
    recordStage('noteSuggestOutcome', i === 0 ? 12 : 6);
    return { limited: false, items: [] };
  }, 1, false);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(await load).toMatchObject({ byOutcome: { empty: {
    withInsert: { count: 1, p95: 12 }, withoutInsert: { count: 19, p95: 6 },
  } } });
});

test('разгрузка очереди после прогрева не компенсирует нехватку ответов в конце', async () => {
  const result = measureSuggestLoad(async i => {
    await delay(i < 250 ? 490 : i < 981 ? 1 : 10_000);
    return { limited: false, items: [1] };
  }, 50, false);
  await vi.runAllTimersAsync();
  const report = await result;
  expect(report).toMatchObject({ count: 1000, useful: 1000, p95: 490, backlog: [24, 0, 0, 19], drainMs: 9980 });
  expect(report.steadyRps).toBeCloseTo(50.33);
  expect(report.windowRps).toEqual([54.8, 50, 46.2]);
  expect(report.pass).toBe(false);
});

test('полезный ответ после внутреннего тайм-аута пула не проходит приёмку', async () => {
  const result = measureSuggestLoad(async i => {
    if (i === 10) recordSql('pool_timeout');
    return { limited: false, items: [1] };
  }, 10, false);
  await vi.runAllTimersAsync();
  expect(await result).toMatchObject({ useful: 200, poolTimeouts: 1, timeouts: 1, pass: false });
});
