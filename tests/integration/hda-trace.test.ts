import { beforeEach, expect, test } from 'vitest';
import { AI_TRACE_LIMIT, ticketAiTrace } from '@/modules/hda/api/trace';
import { clientCtx, staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// "Ход ответа Теза" (план GAP1, пункт CR-5; решение 0522): шкала вызовов модели по обращению из журнала hda_runs без
// текста. Только сотрудники; порядок по времени; итог по числу, времени и стоимости.

let f: Fixture;
beforeEach(async () => {
  f = await seedTwoOrgs();
});

async function run(ticketId: string, orgId: string, values: Record<string, unknown>) {
  const fields: Record<string, unknown> = { org_id: orgId, ticket_id: ticketId, purpose: 'first_line', outcome: 'ok', ...values };
  const names = Object.keys(fields);
  const marks = names.map((_, index) => `$${index + 1}`).join(', ');
  const params = Object.values(fields).map((value) => (typeof value === 'object' && value !== null ? JSON.stringify(value) : value));
  await pools.root.query(`insert into hda_runs (${names.join(', ')}) values (${marks})`, params);
}

test('шкала: вызовы обращения по времени, решение, причина, найденное, время и стоимость; итог', async () => {
  const { ticketId } = f.tickets.aOrg;
  // Время строки ставит база (created_on по умолчанию): вызовы пишутся по порядку.
  await run(ticketId, f.orgA.orgId, { purpose: 'triage', latency_ms: 600, cost_usd: '0.0010', model: 'claude-haiku-5-5' });
  await run(
    ticketId,
    f.orgA.orgId,
    { purpose: 'first_line', decision: 'handoff', handoff_reason: 'low_confidence', confidence: '0.42', found: [{ articleId: f.orgA.orgId, number: 12, score: 0.42 }], latency_ms: 1800, cost_usd: '0.0125', model: 'claude-sonnet-5-5' },
  );
  await run(ticketId, f.orgA.orgId, { purpose: 'ticket_summary', outcome: 'failed', error_code: 'timeout', latency_ms: 30000 });
  await run(f.tickets.aMine.ticketId, f.orgA.orgId, { purpose: 'first_line' });

  const trace = await ticketAiTrace(staffCtx(f.l1), { ticketId });
  expect(trace.steps.map((s) => s.purpose)).toEqual(['triage', 'first_line', 'ticket_summary']);
  expect(trace.steps[1]).toMatchObject({
    decision: 'handoff',
    handoffReason: 'low_confidence',
    confidence: 0.42,
    found: [{ number: 12, score: 0.42 }],
    latencyMs: 1800,
    costUsd: 0.0125,
    model: 'claude-sonnet-5-5',
    flagged: false,
  });
  expect(trace.steps[2]).toMatchObject({ outcome: 'failed', errorCode: 'timeout', found: [] });
  expect(trace.total.count).toBe(3);
  expect(trace.total.latencyMs).toBe(32400);
  expect(trace.total.costUsd).toBeCloseTo(0.0135, 6);
});

test('клиенту шкала недоступна, неверный вход отклоняется, обращение без вызовов пусто', async () => {
  await expect(ticketAiTrace((await clientCtx(f.aUser)) as never, { ticketId: f.tickets.aOrg.ticketId })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(ticketAiTrace(staffCtx(f.l1), { ticketId: 'x' })).rejects.toMatchObject({ code: 'invalid_input' });
  expect(await ticketAiTrace(staffCtx(f.l1), { ticketId: f.tickets.bOrg.ticketId })).toEqual({ steps: [], total: { count: 0, latencyMs: 0, costUsd: 0 } });
});

// HDA2, У14 (решение 0568): шкала показывает первые AI_TRACE_LIMIT вызовов, а итог считает все вызовы обращения.
test('итог по всем вызовам обращения, а не по показанным', async () => {
  const { ticketId } = f.tickets.aOrg;
  await pools.root.query(
    `insert into hda_runs (org_id, ticket_id, purpose, outcome, latency_ms, cost_usd) select $1, $2, 'triage', 'ok', 100, 0.001 from generate_series(1, $3::int)`,
    [f.orgA.orgId, ticketId, AI_TRACE_LIMIT + 5],
  );
  const trace = await ticketAiTrace(staffCtx(f.l1), { ticketId });
  expect(trace.steps).toHaveLength(AI_TRACE_LIMIT);
  expect(trace.total.count).toBe(AI_TRACE_LIMIT + 5);
  expect(trace.total.latencyMs).toBe((AI_TRACE_LIMIT + 5) * 100);
  expect(trace.total.costUsd).toBeCloseTo((AI_TRACE_LIMIT + 5) * 0.001, 6);
});
