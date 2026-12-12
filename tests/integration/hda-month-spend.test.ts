import { afterEach, beforeEach, expect, test } from 'vitest';
import * as z from 'zod';
import type { SystemActor } from '@/db/with-actor';
import { withActor } from '@/db/with-actor';
import { reconcileAiSpend, runAiBudget } from '@/modules/hda/api/budget';
import { callAi } from '@/modules/hda/api/run';
import { monthSpendTx, publicAnswerSpendTx } from '@/modules/hda/core/runs';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { agentL1, asActor, pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Точный месячный предел расходов на AI (разбор модуля hda, план MR3, задача Д; решение 0360, миграция 0341).
// Счётчик месяца ведёт триггер на hda_runs, проверка предела и резерв оценки вызова идут под блокировкой, резерв
// снимается вместе с записью строки журнала. Зависший резерв снимает ai.budget, расхождение счётчика с журналом
// находит ночная сверка.

const SYSTEM: SystemActor = { type: 'system', job: 'ai.first_line' };
const BUDGET: SystemActor = { type: 'system', job: 'ai.budget' };
const schema = z.object({ ok: z.boolean() });
let f: Fixture;
let stub: StubAiClient;

beforeEach(async () => {
  f = await seedTwoOrgs();
  stub = new StubAiClient(() => ({ ok: true }));
  setAiClientForTests(stub);
  await pools.root.query(`delete from hdc_settings where code like 'ai.%'`);
});
afterEach(() => setAiClientForTests());

const setting = (code: string, value: unknown) =>
  pools.root.query(`insert into hdc_settings (code, value) values ($1, $2::jsonb) on conflict (code) do update set value = excluded.value`, [code, JSON.stringify(value)]);
const call = (over: Partial<Parameters<typeof callAi>[1]> = {}) =>
  callAi(SYSTEM, { purpose: 'translation', orgId: null, refId: null, system: 'ПРАВИЛА', data: 'Текст', schema, maxTokens: 1024, ...over });
const spend = () => withActor(BUDGET, (tx) => monthSpendTx(tx));
const reservations = () => pools.root.query(`select count(*)::int as n from hda_spend_reservations`).then((r) => r.rows[0].n as number);

test('счётчик месяца ведёт вставка в журнал: итог, организации, ответы посетителям отдельно', async () => {
  await pools.root.query(
    `insert into hda_runs (org_id, purpose, model, cost_usd, visitor_cost_usd, outcome) values
      ($1, 'first_line', 'claude-sonnet-5-5', 2, 0, 'ok'), ($1, 'triage', 'claude-haiku-5-5', 0.5, 0, 'ok'),
      ($2, 'first_line', 'claude-sonnet-5-5', 1, 0, 'ok'), (null, 'translation', 'claude-haiku-5-5', 0.25, 0, 'ok'),
      (null, 'kb_answer_public', 'claude-haiku-5-5', 0, 5, 'ok')`,
    [f.orgA.orgId, f.orgB.orgId],
  );
  const s = await spend();
  expect(s.total).toBeCloseTo(3.75, 6);
  expect(Object.fromEntries(s.byOrg.map((o) => [o.orgId, o.usd]))).toEqual({ [f.orgA.orgId]: 2.5, [f.orgB.orgId]: 1 });
  expect(await withActor(BUDGET, (tx) => publicAnswerSpendTx(tx))).toBeCloseTo(5, 6);
});

test('счётчик читают сотрудники, как журнал вызовов; пишет только система; резервы видит только система', async () => {
  await pools.root.query(`insert into hda_runs (org_id, purpose, model, cost_usd, outcome) values ($1, 'first_line', 'claude-sonnet-5-5', 2, 'ok')`, [f.orgA.orgId]);
  await pools.root.query(`insert into hda_spend_reservations (month, scope, usd) values (date_trunc('month', now() at time zone 'Asia/Tashkent')::date, 'assistant', 1)`);
  expect((await asActor(pools.app, agentL1, (c) => c.query(`select * from hda_month_spend`))).rowCount).toBe(2);
  expect((await asActor(pools.app, agentL1, (c) => c.query(`select * from hda_spend_reservations`))).rowCount).toBe(0);
  expect((await asActor(pools.app, agentL1, (c) => c.query(`update hda_month_spend set spent_usd = 0`))).rowCount).toBe(0);
  expect((await asActor(pools.app, agentL1, (c) => c.query(`delete from hda_month_spend`))).rowCount).toBe(0);
  await expect(asActor(pools.app, agentL1, (c) => c.query(`insert into hda_spend_reservations (month, scope, usd) values (current_date, 'assistant', 1)`))).rejects.toThrow();
});

test('параллельные вызовы на остатке предела: проходит столько, сколько помещается с резервом, без перерасхода', async () => {
  await setting('ai.monthly_budget_usd', 1);
  // Остаток 0,0025 доллара; оценка одного вызова перевода около 0,0005 (выход 1024 токена по цене Haiku): помещается 4.
  await pools.root.query(`insert into hda_runs (purpose, model, cost_usd, outcome) values ('translation', 'claude-haiku-5-5', 0.9975, 'ok')`);
  // Заглушка отвечает медленно: все вызовы проверяют предел, пока первые ещё ждут ответа.
  stub.broken = 'slow';
  stub.delayMs = 300;
  const results = await Promise.all(Array.from({ length: 20 }, () => call()));
  const ok = results.filter((r) => r.status === 'ok').length;
  const limited = results.filter((r) => r.status === 'limited');
  expect(ok).toBeGreaterThanOrEqual(4);
  expect(limited.length).toBeGreaterThan(0);
  expect(limited.every((r) => r.status === 'limited' && r.limit === 'budget')).toBe(true);
  expect((await spend()).total).toBeLessThanOrEqual(1);
  expect(await reservations()).toBe(0);
});

test('доля организации: сверх доли вызов отклоняется сразу, не дожидаясь задачи ai.budget; снятое администратором отключение пускает', async () => {
  await setting('ai.monthly_budget_usd', 10);
  // Всего 8 из 10 (80%), у организации А 7 при доле 25%.
  await pools.root.query(`insert into hda_runs (org_id, purpose, model, cost_usd, outcome) values ($1, 'first_line', 'claude-sonnet-5-5', 7, 'ok'), ($2, 'first_line', 'claude-sonnet-5-5', 1, 'ok')`, [
    f.orgA.orgId,
    f.orgB.orgId,
  ]);
  const first = (org: Fixture['orgA'], user: string) => call({ purpose: 'first_line', orgId: org.orgId, userId: user, ticketId: null });
  expect(await first(f.orgA, f.aUser.userId)).toEqual({ status: 'limited', limit: 'cutoff' });
  expect((await first(f.orgB, f.bUser.userId)).status).toBe('ok');
  // Отключение, снятое администратором, больше не ставится в этом месяце: проверка доли его тоже не ставит заново.
  await pools.root.query(`insert into hda_org_cutoffs (org_id, month, reason, lifted_on, lifted_by) values ($1, date_trunc('month', now() at time zone 'Asia/Tashkent')::date, 'budget_share', now(), $2)`, [
    f.orgA.orgId,
    f.adminStaff.userId,
  ]);
  expect((await first(f.orgA, f.aUser.userId)).status).toBe('ok');
});

test('неудачный вызов снимает резерв и не добавляет расхода', async () => {
  stub.broken = 'not_json';
  await expect(call()).rejects.toThrow();
  expect(await reservations()).toBe(0);
  // Ответ не по схеме тоже стоит денег: расход по токенам заглушки, но не оценка в 1024 токена выхода.
  expect((await spend()).total).toBeLessThan(0.0001);
});

test('ai.budget снимает резерв старше 10 минут; сверка находит и исправляет расхождение счётчика с журналом', async () => {
  // Время резерва ставит база: старый резерв пишется без триггеров.
  await pools.root.query(
    `begin; set local session_replication_role = replica;
     insert into hda_spend_reservations (month, scope, usd, created_on) values (date_trunc('month', now() at time zone 'Asia/Tashkent')::date, 'assistant', 5, now() - interval '11 minutes'),
       (date_trunc('month', now() at time zone 'Asia/Tashkent')::date, 'assistant', 1, now()); commit;`,
  );
  await runAiBudget(BUDGET);
  expect(await reservations()).toBe(1);
  await pools.root.query(`insert into hda_runs (org_id, purpose, model, cost_usd, outcome) values ($1, 'first_line', 'claude-sonnet-5-5', 2, 'ok')`, [f.orgA.orgId]);
  // Строка журнала без триггера (как при восстановлении из копии): счётчик отстал.
  await pools.root.query(`begin; set local session_replication_role = replica; insert into hda_runs (org_id, purpose, model, cost_usd, outcome) values ('${f.orgA.orgId}', 'first_line', 'claude-sonnet-5-5', 3, 'ok'); commit;`);
  expect((await spend()).total).toBeCloseTo(2, 6);
  expect(await reconcileAiSpend(BUDGET)).toBe(2);
  expect((await spend()).total).toBeCloseTo(5, 6);
  expect(await reconcileAiSpend(BUDGET)).toBe(0);
});
