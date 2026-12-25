import { channel } from 'node:diagnostics_channel';
import { expect, test, vi } from 'vitest';
import { RATE_RULES } from '../helpers/rate-rules';
import { readBatch } from '@/modules/hdc/search/batch';
import { createBreaker } from '@/modules/hdc/search/breaker';
import { searchCounters } from '@/modules/hdc/search';
import { createPostgresReader } from '@/modules/hdc/search/postgres';
import * as scoped from '@/modules/hdc/search/scoped-key';
import { createTypesenseReader } from '@/modules/hdc/search/typesense';
import type { SearchReader } from '@/modules/hdc/search/types';
import { setSearchForTests, setSearchKeysForTests } from '@/modules/hdc/testing';
import { listQueue, listTickets } from '@/modules/hdt/api';
import * as tickets from '@/modules/hdt/core/tickets';
import { clientCtx, staffCtx } from '../integration/helpers/auth';
import { seedBulkTickets } from '../integration/helpers/bulk';
import { pools } from '../integration/helpers/db';
import { liveSearch, typesenseUrl } from '../integration/helpers/search';
import { seedTwoOrgs } from '../integration/isolation/fixture';
import { fallbackDetails, observePauses } from './srch1-fallback-details';
import { measureCall, pilotOwnNumbers, quantiles, recordStage, summarize, usesProvider } from './srch1-metrics';
import { logProfile, profileDuring, resetProfile, startProfile, withIndex } from './srch1-profile';

type Page = { items: { number: number }[]; nextCursor: string | null; searchBasic?: boolean };
const selection = (page: Page) => ({ numbers: page.items.map(row => row.number), cursor: page.nextCursor });

// Время подготовки области учитываем внутри реального поиска. Ни ключ, ни параметры
// области, ни содержимое страниц в диагностический отчёт не попадают.
async function traceFallback(reader: SearchReader, run: () => Promise<void>) {
  const stages = channel('hdt.queue.stage');
  const record = (event: unknown) => {
    const { stage, ms } = event as { stage: string; ms: number };
    recordStage(stage, ms);
  };
  const scopeFor = scoped.scopeFor;
  const scope = vi.spyOn(scoped, 'scopeFor').mockImplementation((...args) => {
    const start = performance.now();
    const result = scopeFor(...args);
    recordStage('scopeFor', performance.now() - start);
    return result;
  });
  const blocked = reader.blocked!;
  reader.blocked = (...args) => {
    const start = performance.now();
    const result = blocked(...args);
    recordStage('breaker', performance.now() - start);
    return result;
  };
  const list = tickets.listTicketRows;
  const rows = vi.spyOn(tickets, 'listTicketRows').mockImplementation(async (...args) => {
    const start = performance.now();
    const page = await list(...args);
    recordStage('listTicketRows', performance.now() - start);
    return page;
  });
  stages.subscribe(record);
  try {
    await profileDuring(run, recordStage, true);
  } finally {
    stages.unsubscribe(record);
    rows.mockRestore();
    reader.blocked = blocked;
    scope.mockRestore();
  }
}

// Только диагностика. Соседние вызовы не заменяют независимые серии пилота.
async function compare(code: string, call: () => Promise<Page>, fallback: SearchReader) {
  const postgres = createPostgresReader();
  setSearchForTests(postgres);
  const expected = selection(await call());
  expect(expected.numbers.length).toBeGreaterThan(0);
  for (const order of [[postgres, fallback], [fallback, postgres]]) {
    const pg: Awaited<ReturnType<typeof measureCall>>[] = [];
    const open: typeof pg = [];
    const finish = observePauses();
    let pauses;
    try {
      for (let i = -3; i < 40; i++) {
        for (const reader of order) {
          setSearchForTests(reader);
          let page: Page | undefined;
          const sample = await measureCall(async () => (page = await call()), true);
          expect(sample.error || sample.limited || sample.timeout).toBeFalsy();
          expect(page?.searchBasic).toBe(true);
          expect(selection(page!)).toEqual(expected);
          if (i >= 0) (reader === postgres ? pg : open).push(sample);
        }
      }
    } finally {
      pauses = finish();
    }
    const sql = summarize(pg);
    const blocked = summarize(open);
    expect(usesProvider(sql, false) && usesProvider(blocked, 'fallback')).toBe(true);
    expect(pg.every((s, i) => s.queries >= 1 && s.queries <= 25 && s.queries === open[i]!.queries)).toBe(true);
    expect(open.every(s => s.indexReason === 'breaker_open' && s.stages?.scopeFor !== undefined && s.stages.breaker !== undefined)).toBe(true);
    expect(pg.every(s => s.stages?.scopeFor === undefined && s.stages?.breaker === undefined)).toBe(true);
    for (const [mode, samples] of [['postgres', pg], ['fallback', open]] as const) {
      const details = fallbackDetails(samples, pauses);
      expect(details.calls.every((row, i) => row.sql?.length === samples[i]!.queries && row.stages?.poolWait !== undefined)).toBe(true);
      const required = code === 'P05/F01' ? ['searchOf', 'queueRowsTx', 'queuePage'] : ['listTicketRows', 'clientPage'];
      expect(details.calls.every(row => required.every(key => row.stages?.[key] !== undefined))).toBe(true);
      logProfile({ diagnostic: 'fallback', code, first: order[0]!.name, mode, ...details });
      const checks = mode === 'postgres' ? 0 : code === 'P05/F01' ? 3 : 1;
      expect(details.calls.every(row => row.batches === checks && row.breakerChecks === checks)).toBe(true);
    }
    logProfile({
      code, first: order[0]!.name, rows: expected.numbers.length, sql, blocked,
      limit: sql.p95 + 2, within: blocked.p95 <= sql.p95 + 2,
      pairedDelta: quantiles(open.map((s, i) => s.ms - pg[i]!.ms)),
    });
  }
}

// Отдельно от SQL проверяем затраты на область с фильтром организации и обработку вариантов.
async function preparation(actor: Awaited<ReturnType<typeof clientCtx>>['actor'], reader: SearchReader, keys: { client: string; staff: string }) {
  for (const q of ['нагрузочное обращение 42', 'нагрузочное обращение '.repeat(8) + '42']) {
    const specs = [{ collection: 'tickets' as const, q, queryBy: ['title_ru', 'description_ru'], perPage: 250 }];
    const scopeMs = [];
    const batch = [];
    for (let i = -20; i < 500; i++) {
      const start = performance.now();
      const scope = scoped.scopeFor(actor, 'tickets', keys);
      const prepared = performance.now();
      const result = await readBatch(reader, scope, specs, 100);
      const end = performance.now();
      expect(result).toEqual({ kind: 'fallback', reason: 'breaker_open' });
      if (i >= 0) {
        scopeMs.push(prepared - start);
        batch.push(end - prepared);
      }
    }
    logProfile({ length: q.length, scope: quantiles(scopeMs), batch: quantiles(batch) });
  }
}

// Вне 40 пар проверяем широкий поиск с непустым курсором и отдельным подсчётом
// статусов. Оба пути читают одну и ту же следующую страницу под тем же актором.
async function checkQueuePages(staff: ReturnType<typeof staffCtx>, reader: SearchReader) {
  const postgres = createPostgresReader();
  const page = (after?: string) => listQueue(staff, {
    queue: 'all', sort: 'updated', q: 'обращение 42', status: 'closed', page: 1, after,
  }, { statusCounts: true });
  let cursor: string | undefined;
  const seen = new Set<number>();
  for (let i = 0; i < 2; i++) {
    setSearchForTests(postgres);
    const expected = await page(cursor);
    expect(expected.statusCounts?.closed).toBeGreaterThan(2000);
    expect(Object.keys(expected.statusCounts!).length).toBeGreaterThan(1);
    expect(expected.nextCursor).toBeTruthy();
    expect(expected.items).toHaveLength(50);
    setSearchForTests(reader);
    const blocked = await page(cursor);
    expect(blocked.searchBasic).toBe(true);
    expect(selection(blocked)).toEqual(selection(expected));
    expect(blocked.statusCounts).toEqual(expected.statusCounts);
    for (const row of blocked.items) {
      expect(row.status).toBe('closed');
      expect(seen.has(row.number)).toBe(false);
      seen.add(row.number);
    }
    cursor = expected.nextCursor!;
    logProfile({ diagnostic: 'queuePages', page: i + 1, rows: blocked.items.length, counts: blocked.statusCounts });
  }
}

test.runIf(process.env.PERF_FALLBACK_SMALL === '1')('SRCH1: соседние пары P05/F01 и P02/F02', async () => {
  expect(withIndex).toBe(true);
  const rule: { limit: number } = RATE_RULES.ticketSearchPerUser;
  const limit = rule.limit;
  try {
    await startProfile('Диагностика отката на 100 005 обращениях');
    const f = await seedTwoOrgs();
    await seedBulkTickets(100_000, 1000, f.l1.userId, { serverId: f.server.serverId, finished: true });
    const own = await pools.root.query(`update hdt_tickets set org_id = $1,
      author_id = case when g % 3 = 0 then $3::uuid else $4::uuid end
      from unnest($2::int[]) g where title = 'Нагрузочное обращение ' || g`,
    [f.orgA.orgId, pilotOwnNumbers(100_000), f.aUser.userId, f.aAdmin.userId]);
    expect(own.rowCount).toBe(100);
    await pools.root.query('analyze hdt_tickets');
    const client = await clientCtx(f.aUser);
    const staff = staffCtx(f.l1);
    const clientSearch = () => listTickets(client, { q: 'нагрузочное обращение 42' });
    const queueSearch = () => listQueue(staff, { queue: 'all', sort: 'updated', q: 'обращение 4242', page: 1 });
    rule.limit = 200;
    console.log('Лимит запросов клиента в тесте', rule.limit);
    const baseline = selection(await clientSearch());
    expect(baseline.numbers).toHaveLength(2);
    const measureClient = async () => {
      let page: Page | undefined;
      const sample = await measureCall(async () => (page = await clientSearch()));
      expect(page && selection(page)).toEqual(baseline);
      return sample;
    };
    const live = await liveSearch();
    const keys = { client: live.keys.clientSearch, staff: live.keys.staffSearch };
    const breaker = createBreaker();
    const send = vi.fn(fetch);
    const reader = createTypesenseReader({ url: typesenseUrl, breaker, fetch: send });
    setSearchForTests(reader);
    setSearchKeysForTests({ ...keys, client: 'revoked-test-key' });
    await traceFallback(reader, async () => {
      const failures = [];
      const started = Date.now();
      for (let i = 0; i < 5; i++) {
        const sample = await measureClient();
        expect(sample.indexFailure && !sample.error && !sample.limited).toBe(true);
        failures.push({ attempt: i + 1, ms: sample.ms, queries: sample.queries, reason: sample.indexReason, ...breaker.state() });
      }
      const until = breaker.state().openUntil!;
      expect(breaker.isOpen()).toBe(true);
      expect(failures.map(row => row.recentFailures)).toEqual([1, 2, 3, 4, 0]);
      expect(until - started).toBeGreaterThanOrEqual(60_000);
      expect(until - started).toBeLessThan(90_000);
      expect(send).toHaveBeenCalledTimes(5);
      const counters = await searchCounters();
      expect(counters.fallbacks).toBe(5);
      logProfile({ diagnostic: 'coldOpen', failures, counters });
      setSearchKeysForTests(keys);
      await preparation(client.actor, reader, keys);
      await compare('P05/F01', queueSearch, reader);
      await compare('P02/F02', clientSearch, reader);
      await checkQueuePages(staff, reader);
      expect(breaker.isOpen()).toBe(true);
      expect(await searchCounters()).toEqual(counters);
      // Сдвигаем только часы выключателя. Длительности остаются по performance.now().
      const clock = vi.spyOn(Date, 'now').mockReturnValue(until - 1);
      try {
        const lastBlocked = await measureClient();
        expect(lastBlocked.indexReason).toBe('breaker_open');
        const openNetworkCalls = send.mock.calls.length - failures.length;
        expect(openNetworkCalls).toBe(0);
        expect(send).toHaveBeenCalledTimes(5);
        clock.mockReturnValue(until);
        const recovery = await measureClient();
        expect(recovery.indexSuccesses).toBe(1);
        expect(recovery.error || recovery.limited || recovery.indexFailure).toBeFalsy();
        expect(send).toHaveBeenCalledTimes(6);
        expect(breaker.state()).toEqual({ open: false, recentFailures: 0, openUntil: null });
        logProfile({ diagnostic: 'probe', lastBlocked, openNetworkCalls, recovery, state: breaker.state() });
      } finally {
        clock.mockRestore();
      }
    });
  } finally {
    rule.limit = limit;
    resetProfile();
  }
});
