import { beforeEach, expect, test } from 'vitest';
import { kbPublicBudgetUsd } from '@/modules/hda/api/run';
import { kbAnswerSettingsView, saveKbAnswerSettings } from '@/modules/hda/api/settings';
import { answerEnabled } from '@/modules/hdk/api/answer';
import { staffCtx } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Веха K4, поток Д, решение 0238 (задача координатора сверх плана): настройки ответа AI по справке рядом с экраном
// настроек AI. Включение kb.answer_enabled и месячный предел расходов посетителей ai.kb_public_budget_usd меняет только
// администратор со свежим входом; каждое изменение пишет журнал аудита той же транзакцией, как остальные настройки AI.

let f: Fixture;

beforeEach(async () => {
  f = await seedTwoOrgs();
  await pools.root.query(`delete from hdc_settings where code in ('kb.answer_enabled', 'ai.kb_public_budget_usd')`);
  await pools.root.query(`delete from hda_runs`);
});

const audited = async () =>
  (await pools.root.query(`select object_id, diff from hdc_audit_log where action = 'settings.changed' and object_id in ('kb.answer_enabled', 'ai.kb_public_budget_usd') order by created_on, object_id`)).rows;

test('defaults: answers off, budget 100 dollars, spend of visitor answers this month', async () => {
  await pools.root.query(`insert into hda_runs (purpose, model, visitor_cost_usd, cost_usd, outcome) values ('kb_answer_public', 'claude-haiku-5-5', 1.25, 0, 'ok'), ('first_line', 'claude-sonnet-5-5', 0, 7, 'ok')`);
  const view = await kbAnswerSettingsView(staffCtx(f.adminStaff));
  // Общий расход помощника в расход посетителей не входит.
  expect(view).toEqual({ enabled: false, clarify: false, publicBudgetUsd: 100, publicSpentUsd: 1.25 });
});

test('only a fresh admin changes the settings, every change is audited, the answer path reads them', async () => {
  const admin = staffCtx(f.adminStaff);
  const form = { enabled: 'on', publicBudgetUsd: '40' };
  await expect(kbAnswerSettingsView(staffCtx(f.care))).rejects.toMatchObject({ code: 'forbidden' });
  await expect(saveKbAnswerSettings(staffCtx(f.care), form)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(saveKbAnswerSettings({ ...admin, freshAuthAt: new Date(Date.now() - 3600_000) }, form)).rejects.toMatchObject({ code: 'stale_session' });
  for (const bad of [{ publicBudgetUsd: '-1' }, { publicBudgetUsd: '100001' }, { publicBudgetUsd: 'много' }, { enabled: 'on' }, { ...form, extra: '1' }])
    await expect(saveKbAnswerSettings(admin, bad), JSON.stringify(bad)).rejects.toMatchObject({ code: 'invalid_input' });
  expect(await audited()).toEqual([]);

  await saveKbAnswerSettings(admin, form);
  expect(await answerEnabled()).toBe(true);
  expect(await kbPublicBudgetUsd()).toBe(40);
  expect(await kbAnswerSettingsView(admin)).toMatchObject({ enabled: true, publicBudgetUsd: 40 });
  expect(await audited()).toEqual([
    { object_id: 'ai.kb_public_budget_usd', diff: { code: 'ai.kb_public_budget_usd', to: 40 } },
    { object_id: 'kb.answer_enabled', diff: { code: 'kb.answer_enabled', to: true } },
  ]);

  // Без изменений: записей нет. Снятая отметка выключает ответы.
  await saveKbAnswerSettings(admin, form);
  expect(await audited()).toHaveLength(2);
  await saveKbAnswerSettings(admin, { publicBudgetUsd: '40' });
  expect(await answerEnabled()).toBe(false);
  expect((await audited()).map((row) => row.object_id)).toEqual(['ai.kb_public_budget_usd', 'kb.answer_enabled', 'kb.answer_enabled']);
});

test('the database itself lets only an admin write these settings', async () => {
  // Политика hdc_settings: запись только администратору. Сотрудник не меняет включение и обходом кода.
  await expect(
    asActor(pools.app, f.care.actor, (c) => c.query(`insert into hdc_settings (code, value) values ('kb.answer_enabled', 'true'::jsonb)`)),
  ).rejects.toThrow();
  expect(await answerEnabled()).toBe(false);
});

// MR12 часть Б (решение 0510): уточняющий вопрос включается отдельной отметкой, по умолчанию выключен; включение и
// выключение пишут запись журнала аудита той же транзакцией.
test('уточняющий вопрос: отдельная отметка, по умолчанию выключен, каждое изменение в журнале', async () => {
  const admin = staffCtx(f.adminStaff);
  const clarifyAudit = async () => (await pools.root.query(`select diff from hdc_audit_log where action = 'settings.changed' and object_id = 'kb.answer_clarify_enabled' order by created_on`)).rows;
  await saveKbAnswerSettings(admin, { enabled: 'on', publicBudgetUsd: '100' });
  expect(await kbAnswerSettingsView(admin)).toMatchObject({ enabled: true, clarify: false });
  expect(await clarifyAudit()).toEqual([]);
  await saveKbAnswerSettings(admin, { enabled: 'on', clarify: 'on', publicBudgetUsd: '100' });
  expect(await kbAnswerSettingsView(admin)).toMatchObject({ clarify: true });
  await saveKbAnswerSettings(admin, { enabled: 'on', publicBudgetUsd: '100' });
  expect(await clarifyAudit()).toEqual([{ diff: { code: 'kb.answer_clarify_enabled', to: true } }, { diff: { code: 'kb.answer_clarify_enabled', from: true, to: false } }]);
});
