import { expect, test, vi } from 'vitest';
import { drizzle } from 'drizzle-orm/pg-proxy';
import type { Tx } from '@/db/client';
import * as sqlSearch from '@/db/search';
import { withActor } from '@/db/with-actor';
import { readBatch } from '@/modules/hdc/search/batch';
import { createBreaker } from '@/modules/hdc/search/breaker';
import { scopeFor } from '@/modules/hdc/search/scoped-key';
import { createTypesenseReader } from '@/modules/hdc/search/typesense';
import type { SearchSpec } from '@/modules/hdc/search/types';
import { queueRowsWithCountsTx } from '@/modules/hdt/core/agent-queues';
import { fallbackDetails } from '../perf/srch1-fallback-details';
import { quantiles } from '../perf/srch1-metrics';

const signatures = vi.hoisted(() => ({ count: 0 }));
vi.mock('@/db/with-actor', () => ({ withActor: vi.fn() }));
vi.mock('@/modules/hdu/api/guests', () => ({ SERVICE_ORG_ID: '00000000-0000-7000-8000-000000000003' }));
vi.mock('@/modules/hdt/core/tags', () => ({}));
vi.mock('@/modules/hdt/core/sla', () => ({}));
vi.mock('@/modules/hdt/core/unidentified', () => ({}));
vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, createHmac(...args: Parameters<typeof crypto.createHmac>) {
    signatures.count++;
    return crypto.createHmac(...args);
  } };
});

const staff = { type: 'staff', userId: '00000000-0000-7000-8000-000000000002', staffRole: 'agent_l1' } as const;
const keys = { staff: 'test-staff-search', client: 'test-client-search' };

test('SRCH1: больше 2000 совпадений, одна подготовка поиска для страницы и счётчиков без статуса', async () => {
  const params: unknown[][] = [];
  const tx = drizzle(async (_sql, values) => {
    params.push(values);
    if (params.length === 1) return { rows: Array(2001).fill(['id', 'new']) };
    if (params.length === 2) return { rows: [] };
    return { rows: [['new', 2001]] };
  });
  vi.mocked(withActor).mockImplementationOnce((_actor, run) => run(tx as unknown as Tx));
  const prepare = vi.spyOn(sqlSearch, 'searchText');
  try {
    const page = await queueRowsWithCountsTx(staff, {
      queue: 'all', sort: 'updated', limit: 51, offset: 0, filter: { status: 'closed' },
      search: { text: 'обращение 42', orgIds: [], authorIds: [] },
    });
    expect(page).toEqual({ rows: [], statusCounts: { new: 2001 } });
    expect(params.map(values => values.includes('closed'))).toEqual([false, true, false]);
    expect(params.every(values => values.includes('%42%') && values.includes('sales'))).toBe(true);
    expect(prepare).toHaveBeenCalledTimes(2);
  } finally {
    prepare.mockRestore();
  }
});

test('SRCH1: открытый выключатель проверяет области трёх поисков очереди без подписей и сети до пробы', async () => {
  const breaker = createBreaker();
  const send = vi.fn(async () => Response.json({ results: [{ found: 0, hits: [] }] }));
  const reader = createTypesenseReader({ url: 'http://typesense:8108', breaker, fetch: send });
  const spec: SearchSpec = { collection: 'tickets', q: 'обращение 4242', queryBy: ['title_ru'], perPage: 250, page: 1 };
  const start = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
  try {
    for (const offset of [0, 1, 2, 3, 30_000]) breaker.failure(start + offset);
    expect(breaker.state(start + 30_000)).toEqual({ open: false, recentFailures: 4, openUntil: null });
    breaker.failure(start + 30_000);
    clock.mockReturnValue(start + 89_999);
    signatures.count = 0;
    for (const collection of ['orgs', 'people', 'tickets'] as const) {
      const scope = scopeFor(staff, collection === 'tickets' ? 'tickets' : 'directory', keys);
      expect(await readBatch(reader, scope, [{ ...spec, collection }], 100)).toEqual({ kind: 'fallback', reason: 'breaker_open' });
    }
    await expect(readBatch(reader, scopeFor(staff, 'directory', keys), [spec], 100)).rejects.toThrow(/вне области/);
    expect(send).not.toHaveBeenCalled();
    expect(signatures.count).toBe(0);
    clock.mockReturnValue(start + 90_000);
    const probe = scopeFor(staff, 'tickets', keys);
    expect(await readBatch(reader, probe, [spec], 100)).toEqual({ kind: 'ids', results: [{ found: 0, hits: [] }] });
    expect(probe.value.length).toBeGreaterThan(0);
    expect(signatures.count).toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(breaker.state()).toEqual({ open: false, recentFailures: 0, openUntil: null });
  } finally {
    clock.mockRestore();
  }
});

test('SRCH1: фильтр клиента и срок закреплены до первого чтения ключа', () => {
  const client = { type: 'client', userId: staff.userId, orgId: '00000000-0000-7000-8000-000000000003', orgRole: 'client_user' } as const;
  const scope = scopeFor(client, 'tickets', keys, new Date(10_000));
  expect(Reflect.set(scope.embedded, 'filter_by', '')).toBe(false);
  expect(Reflect.set(scope.embedded, 'expires_at', 999)).toBe(false);
  const signed = JSON.parse(Buffer.from(scope.value, 'base64').toString('utf8').slice(48));
  expect(signed).toMatchObject({
    filter_by: `org_id:=${client.orgId} && (visibility:=org || author_id:=${client.userId})`,
    expires_at: 70,
  });
});

test('SRCH1: диагностика сохраняет порядок 40 попыток и три самых медленных без округления', () => {
  const samples = Array.from({ length: 40 }, (_, index) => ({
    started: index * 100, finished: index * 100 + 40 - index, ms: 40 - index,
    stages: { searchOf: 2, queueRowsTx: 4, poolWait: 1, sql: 4 },
    spans: [
      { stage: 'sql', fromMs: 0, ms: 1 },
      { stage: 'sql', fromMs: 2, ms: 3 },
      { stage: 'listTicketRows', fromMs: 1, ms: 5 },
      { stage: 'poolWait', fromMs: 0, ms: 1, pool: 'app' as const, connection: 3 },
      { stage: 'connectionHeld', fromMs: 1, ms: 5, pool: 'app' as const, connection: 3 },
      { stage: 'breaker', fromMs: 0, ms: 0.01 },
      { stage: 'readBatch', fromMs: 0, ms: 0.03 },
    ],
  }));
  samples[20]!.ms = 38.00001;
  samples[20]!.finished = samples[20]!.started + samples[20]!.ms;
  const report = fallbackDetails(samples, [
    { kind: 'gc', start: 38, ms: 65 },
    { kind: 'timer', start: 8, ms: 3 },
    { kind: 'timer', start: 10, ms: 2 },
  ]);
  expect(report.calls.map(call => call.ms)).toEqual(samples.map(sample => sample.ms));
  expect(report.slowest).toEqual([1, 2, 21]);
  expect(report.calls[20]!.ms).toBe(quantiles(samples.map(sample => sample.ms)).p95);
  expect(report.calls[0]).toMatchObject({
    attempt: 1, gcMs: 2, maxTimerLagMs: 3, stages: { ...samples[0]!.stages, clientPage: 34 }, sql: samples[0]!.spans.slice(0, 2),
    started: 0, finished: 40, connections: samples[0]!.spans.slice(3, 5), batches: 1, breakerChecks: 1,
  });
  expect(report.calls[1]).toMatchObject({ gcMs: 3, maxTimerLagMs: 0 });
  expect(report.calls[2]).toMatchObject({ gcMs: 0, maxTimerLagMs: 0 });
  expect(() => fallbackDetails(samples.slice(1), [])).toThrow(/40/);
});
