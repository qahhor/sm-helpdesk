import { beforeEach, expect, test } from 'vitest';
import { withActor } from '@/db/with-actor';
import { runAiBudget } from '@/modules/hda/api/budget';
import { aiSettingsView, kbAnswerSettingsView, liftAiCutoff } from '@/modules/hda/api/settings';
import { activeCutoffTx, insertRunTx, monthSpendTx, publicAnswerSpendTx } from '@/modules/hda/core/runs';
import { staffCtx } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Проход исправлений K3 и K4, находка B-I4 (решение 0239; правило отката на один выпуск, решение 0228). Прежний код
// (выпуск до K4, коммит 0cfa6c0) работает на базе после новых миграций и ведёт себя как до K4: отметка исчерпания
// предела посетителей не выключает помощника всем, расход посетителей не входит в общий предел. Запросы прежнего кода
// ниже повторяют тексты activeCutoffTx и monthSpendTx из 0cfa6c0 (src/modules/hda/core/runs.ts).

const SYSTEM = { type: 'system', job: 'ai.budget' } as const;
const MONTH = `date_trunc('month', now() at time zone 'Asia/Tashkent')::date`;
const MONTH_START = `date_trunc('month', now() at time zone 'Asia/Tashkent') at time zone 'Asia/Tashkent'`;

/** Прежний activeCutoffTx: любая строка месяца без организации значит "отключены все". */
async function oldActiveCutoff(orgId: string | null): Promise<'all' | 'org' | null> {
  const rows = (await asActor(pools.app, SYSTEM, (c) => c.query(`select org_id from hda_org_cutoffs where month = ${MONTH} and lifted_on is null`))).rows as { org_id: string | null }[];
  if (rows.some((r) => r.org_id === null)) return 'all';
  return orgId && rows.some((r) => r.org_id === orgId) ? 'org' : null;
}

/** Прежний monthSpendTx: все строки журнала месяца, без исключения целей. */
async function oldMonthSpend(): Promise<number> {
  const rows = (await asActor(pools.app, SYSTEM, (c) => c.query(`select org_id, sum(cost_usd) as usd from hda_runs where created_on >= ${MONTH_START} group by org_id`))).rows as { usd: string }[];
  return rows.reduce((sum, r) => sum + Number(r.usd), 0);
}

let f: Fixture;

beforeEach(async () => {
  f = await seedTwoOrgs();
  await pools.root.query(`delete from hdc_settings where code in ('ai.kb_public_budget_usd', 'ai.monthly_budget_usd')`);
  await pools.root.query(`delete from hda_runs`);
  await pools.root.query(`delete from hda_org_cutoffs`);
});

test('visitor budget exhausted: the code of the previous release still sees the assistant on and the old spend', async () => {
  // Расход посетителей сверх их предела (100 долларов по умолчанию) и обычный вызов организации.
  await withActor(SYSTEM, async (tx) => {
    await insertRunTx(tx, { orgId: null, refId: null, purpose: 'kb_answer_public', model: 'claude-haiku-5-5', inputTokens: 1, outputTokens: 1, costUsd: 150, latencyMs: 1, outcome: 'ok', errorCode: null });
    await insertRunTx(tx, { orgId: f.orgA.orgId, refId: null, purpose: 'first_line', model: 'claude-sonnet-5-5', inputTokens: 1, outputTokens: 1, costUsd: 3, latencyMs: 1, outcome: 'ok', errorCode: null });
  });
  const result = await runAiBudget(SYSTEM);
  expect(result).toMatchObject({ publicCut: true, allCut: false, orgsCut: 0, spentUsd: 3 });

  // Новый код: помощник включён, посетители отключены, их расход считается отдельно.
  await withActor(SYSTEM, async (tx) => {
    expect(await activeCutoffTx(tx, f.orgA.orgId)).toBeNull();
    expect((await monthSpendTx(tx)).total).toBe(3);
    expect(await publicAnswerSpendTx(tx)).toBe(150);
  });
  // Прежний код на той же базе: как до K4.
  expect(await oldActiveCutoff(f.orgA.orgId)).toBeNull();
  expect(await oldActiveCutoff(null)).toBeNull();
  expect(await oldMonthSpend()).toBe(3);

  // Экран настроек AI показывает отметку посетителей, администратор её снимает с записью в журнал.
  const admin = staffCtx(f.adminStaff);
  const view = await aiSettingsView(admin);
  expect(view.spentUsd).toBe(3);
  expect(view.cutoffs).toEqual([expect.objectContaining({ orgId: null, reason: 'kb_public' })]);
  expect((await kbAnswerSettingsView(admin)).publicSpentUsd).toBe(150);
  await liftAiCutoff(admin, { cutoffId: view.cutoffs[0]!.cutoffId });
  expect((await aiSettingsView(admin)).cutoffs).toEqual([]);
  expect((await pools.root.query(`select diff from hdc_audit_log where object_id = 'ai.cutoff' order by created_on`)).rows.map((r) => r.diff)).toEqual([
    { cut: 'kb_public' },
    { lifted: view.cutoffs[0]!.cutoffId, reason: 'kb_public' },
  ]);
});

test('cutoff reasons are back to the previous release, visitor spend is kept out of cost_usd', async () => {
  // Прежняя задача ai.budget пишет только budget_share и budget_total: ограничения таблицы как до K4.
  await expect(pools.root.query(`insert into hda_org_cutoffs (org_id, month, reason) values (null, ${MONTH}, 'kb_public')`)).rejects.toThrow(/hda_org_cutoffs_c/);
  await pools.root.query(`insert into hda_org_cutoffs (org_id, month, reason) values (null, ${MONTH}, 'budget_total')`);
  expect(await oldActiveCutoff(null)).toBe('all');
  // Цели kb_answer_public у прежнего кода нет, строки посетителей пишет только новый: расход в cost_usd у этой цели не
  // принимается, он живёт в своём столбце, и прежний monthSpendTx его не видит.
  await expect(pools.root.query(`insert into hda_runs (purpose, model, outcome, cost_usd) values ('kb_answer_public', 'claude-haiku-5-5', 'ok', 1)`)).rejects.toThrow(/hda_runs_c/);
});
