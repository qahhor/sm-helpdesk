import { afterEach, beforeEach, expect, test } from 'vitest';
import * as z from 'zod';
import type { SystemActor } from '@/db/with-actor';
import { runAiBudget } from '@/modules/hda/api/budget';
import { assistantEligible } from '@/modules/hda/api/eligibility';
import { callAi } from '@/modules/hda/api/run';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// HDA2, часть Б (решение 0568): месячный бюджет доходит до отключения и уведомления (Б2, FR-AI-17), суточные пределы
// учитывают идущие вызовы (К1), отключённая организация не попадает в модель ни одной целью (Б9), бесплатный повтор
// проверяется до пределов (М10), сбой записи журнала после ответа модели не теряет стоимость (К9).

const SYSTEM: SystemActor = { type: 'system', job: 'ai.first_line' };
const BUDGET: SystemActor = { type: 'system', job: 'ai.budget' };
const schema = z.object({ ok: z.boolean() });
let f: Fixture;
let stub: StubAiClient;

/** Заглушка, отвечающая через 150 мс: вызовы идут одновременно. */
function slowStub(): StubAiClient {
  const slow = new StubAiClient(() => ({ ok: true }));
  const complete = slow.complete.bind(slow);
  slow.complete = (async (request) => {
    await new Promise((resolve) => setTimeout(resolve, 150));
    return complete(request);
  }) as typeof slow.complete;
  return slow;
}

beforeEach(async () => {
  f = await seedTwoOrgs();
  stub = new StubAiClient(() => ({ ok: true }));
  setAiClientForTests(stub);
  await pools.root.query(`delete from hdc_settings where code like 'ai.%'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('ai.enabled', 'true'::jsonb)`);
  await pools.root.query(`delete from hda_runs`);
  await pools.root.query(`delete from hda_org_cutoffs`);
  await pools.root.query(`delete from hda_spend_reservations`);
  await pools.root.query(`delete from hdn_notifications where kind = 'ai_budget'`);
});
afterEach(() => setAiClientForTests());

const setting = (code: string, value: unknown) =>
  pools.root.query(`insert into hdc_settings (code, value) values ($1, $2::jsonb) on conflict (code) do update set value = excluded.value`, [code, JSON.stringify(value)]);

const call = (over: Partial<Parameters<typeof callAi>[1]> = {}) =>
  callAi(SYSTEM, {
    purpose: 'first_line',
    orgId: f.orgA.orgId,
    refId: null,
    ticketId: f.tickets.aOrg.ticketId,
    userId: f.aUser.userId,
    system: 'ПРАВИЛА',
    data: '<ticket>Документ HDA2-БЮДЖЕТ не проводится</ticket>',
    schema,
    maxTokens: 1024,
    ...over,
  });

test('Б2: остаток бюджета меньше оценки вызова: после отказов задача ai.budget отключает всех и шлёт уведомление 100%', async () => {
  await setting('ai.monthly_budget_usd', 10);
  // Израсходовано 9,999: каждый вызов отказывает по резерву, а прежнее правило ждало ровно 100%.
  await pools.root.query(`insert into hda_runs (org_id, purpose, model, cost_usd, outcome) values (null, 'translation', 'claude-sonnet-5-5', 9.999, 'ok')`);
  for (let i = 0; i < 3; i++) expect(await call({ userId: null })).toEqual({ status: 'limited', limit: 'budget' });
  expect(await assistantEligible(SYSTEM, { orgId: f.orgB.orgId })).toBe(true);
  const result = await runAiBudget(BUDGET);
  expect(result).toMatchObject({ allCut: true });
  expect((await pools.root.query(`select payload from hdn_notifications where kind = 'ai_budget'`)).rows.map((r) => r.payload.percent)).toEqual([100]);
  expect((await pools.root.query(`select count(*)::int as n from hda_org_cutoffs where org_id is null and reason = 'budget_total'`)).rows[0].n).toBe(1);
  expect(await assistantEligible(SYSTEM, { orgId: f.orgB.orgId })).toBe(false);
});

test('Б2: 80% без превышения долей: одно уведомление за месяц, повторный запуск второго не шлёт', async () => {
  await setting('ai.monthly_budget_usd', 10);
  await pools.root.query(`insert into hda_runs (org_id, purpose, model, cost_usd, outcome) values (null, 'translation', 'claude-sonnet-5-5', 8.1, 'ok')`);
  expect(await runAiBudget(BUDGET)).toMatchObject({ orgsCut: 0, allCut: false });
  expect(await runAiBudget(BUDGET)).toMatchObject({ orgsCut: 0, allCut: false });
  expect((await pools.root.query(`select payload from hdn_notifications where kind = 'ai_budget'`)).rows.map((r) => r.payload)).toEqual([{ percent: 80, orgs: 0 }]);
});

test('К1: до предела организации один вызов, шесть параллельных вызовов зовут модель один раз', async () => {
  await setting('ai.org_daily_limit', 1);
  await setting('ai.user_daily_limit', 50);
  const slow = slowStub();
  setAiClientForTests(slow);
  const users = [f.aUser.userId, f.aAdmin.userId, f.aUser.userId, f.aAdmin.userId, f.aUser.userId, f.aAdmin.userId];
  const results = await Promise.all(users.map((userId, i) => call({ userId, data: `<ticket>Разный текст ${i}</ticket>` })));
  expect(slow.calls).toHaveLength(1);
  expect(results.filter((r) => r.status === 'ok')).toHaveLength(1);
  expect(results.filter((r) => r.status === 'limited')).toHaveLength(5);
});

test('Б9: организация отключена по доле: черновик решения и кандидат по её обращению модель не зовут', async () => {
  await pools.root.query(`insert into hda_org_cutoffs (month, org_id, reason) values (date_trunc('month', now() at time zone 'Asia/Tashkent')::date, $1, 'budget_share')`, [f.orgA.orgId]);
  expect(await call({ purpose: 'solution_draft', userId: null })).toEqual({ status: 'limited', limit: 'cutoff' });
  expect(await call({ purpose: 'candidate', userId: null })).toEqual({ status: 'limited', limit: 'cutoff' });
  expect(stub.calls).toHaveLength(0);
  // Цели без организации отключение организации не касается.
  expect((await call({ purpose: 'translation', orgId: null, userId: null, ticketId: null })).status).toBe('ok');
});

test('М10: предел организации исчерпан, тот же текст даёт повтор без резерва', async () => {
  const first = await call({ detectRepeat: true });
  if (first.status !== 'ok') throw new Error('ожидался ответ');
  await pools.root.query(`update hda_runs set decision = 'handoff', handoff_reason = 'low_confidence' where run_id = $1`, [first.runId]);
  await setting('ai.org_daily_limit', 1);
  expect(await call({ detectRepeat: true, userId: f.aAdmin.userId })).toMatchObject({ status: 'repeated' });
  expect(stub.calls).toHaveLength(1);
  expect((await pools.root.query(`select count(*)::int as n from hda_spend_reservations`)).rows[0].n).toBe(0);
});

test('К9: одноразовый сбой записи журнала после ответа модели: стоимость записана, строки failed нет', async () => {
  // Последовательность не откатывается вместе с транзакцией: сбой ровно один раз.
  await pools.root.query(`drop sequence if exists hda2_fail_seq`);
  await pools.root.query(`create sequence hda2_fail_seq`);
  await pools.root.query(`create or replace function hda2_fail_once_fn() returns trigger language plpgsql security definer as $$
    begin
      if new.outcome = 'ok' and nextval('hda2_fail_seq') = 1 then raise exception 'hda2: сбой записи'; end if;
      return new;
    end $$`);
  await pools.root.query(`create trigger hda2_fail_once_t before insert on hda_runs for each row execute function hda2_fail_once_fn()`);
  try {
    const result = await call();
    expect(result.status).toBe('ok');
    const rows = (await pools.root.query(`select outcome, cost_usd::float as cost from hda_runs`)).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0].outcome).toBe('ok');
    expect(rows[0].cost).toBeGreaterThan(0);
  } finally {
    await pools.root.query(`drop trigger if exists hda2_fail_once_t on hda_runs`);
    await pools.root.query(`drop function if exists hda2_fail_once_fn()`);
    await pools.root.query(`drop sequence if exists hda2_fail_seq`);
  }
});
