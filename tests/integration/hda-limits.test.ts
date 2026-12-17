import { afterEach, beforeEach, expect, test } from 'vitest';
import * as z from 'zod';
import type { SystemActor } from '@/db/with-actor';
import { runAiBudget } from '@/modules/hda/api/budget';
import { callAi } from '@/modules/hda/api/run';
import { pretranslateMessages, uiTranslationCall } from '@/modules/hda/api/ui-translate';
import { aiSettingsView, liftAiCutoff, saveAiModels, saveAiSettings } from '@/modules/hda/api/settings';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { staffCtx } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Журнал, модели, пределы и настройки AI (план M5b, задача 1; FR-ADM-09, FR-AI-17, FR-AI-21, 9.2, 10.5).

const SYSTEM: SystemActor = { type: 'system', job: 'ai.first_line' };
const schema = z.object({ ok: z.boolean() });
const TEXT = 'Документ ТЕКСТ-ОБРАЩЕНИЯ-7781 не проводится';
let f: Fixture;
let stub: StubAiClient;

beforeEach(async () => {
  f = await seedTwoOrgs();
  stub = new StubAiClient(() => ({ ok: true }));
  setAiClientForTests(stub);
  await pools.root.query(`delete from hdc_settings where code like 'ai.%'`);
  await pools.root.query(`delete from hda_runs`);
  await pools.root.query(`delete from hda_org_cutoffs`);
});
afterEach(() => setAiClientForTests());

const call = (over: Partial<Parameters<typeof callAi>[1]> = {}) =>
  callAi(SYSTEM, {
    purpose: 'first_line',
    orgId: f.orgA.orgId,
    refId: null,
    ticketId: f.tickets.aOrg.ticketId,
    userId: f.aUser.userId,
    system: 'ПРАВИЛА',
    data: `<ticket>${TEXT}</ticket>`,
    schema,
    maxTokens: 1024,
    ...over,
  });

async function setting(code: string, value: unknown) {
  await pools.root.query(`insert into hdc_settings (code, value) values ($1, $2::jsonb) on conflict (code) do update set value = excluded.value`, [code, JSON.stringify(value)]);
}

test('строка журнала первой линии: обращение, автор, модель цели, хеш входа; текста обращения нет ни в одной колонке', async () => {
  const outcome = await call({ detectRepeat: true });
  expect(outcome.status).toBe('ok');
  // Модель первой линии по умолчанию: Sonnet 5.5 (решение 1).
  expect(stub.calls[0]!.model).toBe('claude-sonnet-5-5');
  const [run] = (await pools.root.query(`select * from hda_runs`)).rows;
  expect(run).toMatchObject({ purpose: 'first_line', ticket_id: f.tickets.aOrg.ticketId, user_id: f.aUser.userId, org_id: f.orgA.orgId, outcome: 'ok' });
  expect(run.input_hash).toMatch(/^[0-9a-f]{64}$/);
  // Заглушка считается по цене выбранной модели.
  expect(Number(run.cost_usd)).toBeGreaterThan(0);
  for (const value of Object.values(run)) expect(String(value)).not.toContain('ТЕКСТ-ОБРАЩЕНИЯ-7781');
  // Колонки текста в журнале не появились: перечень колонок закрыт.
  const columns = (await pools.root.query(`select column_name, data_type from information_schema.columns where table_name = 'hda_runs'`)).rows;
  for (const c of columns.filter((c) => c.data_type === 'text'))
    // flag_comment (задача 8): комментарий сотрудника к отметке "неверно", не текст запроса и не ответ модели.
    expect(['purpose', 'model', 'outcome', 'error_code', 'created_by', 'modified_by', 'decision', 'handoff_reason', 'input_hash', 'flag_reason', 'review_result', 'flag_comment']).toContain(c.column_name);
  // В колонку хеша текст не положить.
  await expect(pools.root.query(`update hda_runs set input_hash = $1`, [TEXT])).rejects.toThrow(/hda_runs_c9/);
});

test('клиент не читает журнал и отключения ни одной строки', async () => {
  await call();
  await pools.root.query(`insert into hda_org_cutoffs (org_id, month, reason) values ($1, date_trunc('month', now())::date, 'budget_share')`, [f.orgA.orgId]);
  for (const table of ['hda_runs', 'hda_org_cutoffs']) {
    const rows = await asActor(pools.app, f.aAdmin.actor, async (c) => (await c.query(`select * from ${table}`)).rows);
    expect(rows, table).toHaveLength(0);
  }
});

test('модель по настройке ai.models; ответ запасной модели считается по её цене', async () => {
  await setting('ai.models', { first_line: 'claude-opus-5-5' });
  await call();
  expect(stub.calls[0]!.model).toBe('claude-opus-5-5');
});

test('повтор того же входа в организации за 24 часа (решение 12): модель не вызывается, строка repeated с прошлым выбором', async () => {
  const first = await call({ detectRepeat: true });
  if (first.status !== 'ok') throw new Error('ожидался ответ');
  await pools.root.query(`update hda_runs set decision = 'answer', solution_id = $1 where run_id = $2`, ['01900000-0000-7000-8000-0000000000aa', first.runId]);
  const again = await call({ detectRepeat: true, data: `<ticket>${TEXT.toUpperCase().replace(" ", "   ")}</ticket>` });
  expect(again).toMatchObject({ status: 'repeated', prior: { decision: 'answer', solutionId: '01900000-0000-7000-8000-0000000000aa' } });
  expect(stub.calls).toHaveLength(1);
  // Другая организация с тем же текстом вызывает модель.
  expect((await call({ detectRepeat: true, orgId: f.orgB.orgId, userId: f.bUser.userId })).status).toBe('ok');
  expect(stub.calls).toHaveLength(2);
  const outcomes = (await pools.root.query(`select outcome, model, input_tokens from hda_runs order by created_on`)).rows;
  expect(outcomes[1]).toEqual({ outcome: 'repeated', model: null, input_tokens: 0 });
});

test('суточные пределы первой линии на пользователя и на организацию (решение 11): после предела модель не вызывается', async () => {
  await setting('ai.user_daily_limit', 2);
  await setting('ai.org_daily_limit', 3);
  expect((await call()).status).toBe('ok');
  expect((await call()).status).toBe('ok');
  expect(await call()).toEqual({ status: 'limited', limit: 'user' });
  // Другой пользователь той же организации: ещё один вызов до предела организации.
  expect((await call({ userId: f.aAdmin.userId })).status).toBe('ok');
  expect(await call({ userId: f.aAdmin.userId })).toEqual({ status: 'limited', limit: 'org' });
  // Другая организация не затронута: один клиент не выключает помощника всем.
  expect((await call({ orgId: f.orgB.orgId, userId: f.bUser.userId })).status).toBe('ok');
  expect(stub.calls).toHaveLength(4);
  // Черновики и переводы считает свой суточный предел: первая линия его не расходует.
  expect((await call({ purpose: 'solution_draft', userId: null, ticketId: null })).status).toBe('ok');
});

test('месячный предел и задача ai.budget (решение 11): от 80% отключаются расходующие организации, от 100% все; уведомление администраторам один раз', async () => {
  await setting('ai.monthly_budget_usd', 10);
  // Организация А израсходовала 7 долларов, Б 1: всего 8, это 80%.
  await pools.root.query(`insert into hda_runs (org_id, purpose, model, cost_usd, outcome) values ($1, 'first_line', 'claude-sonnet-5-5', 7, 'ok'), ($2, 'first_line', 'claude-sonnet-5-5', 1, 'ok')`, [f.orgA.orgId, f.orgB.orgId]);
  const budget = await runAiBudget({ type: 'system', job: 'ai.budget' });
  expect(budget).toMatchObject({ orgsCut: 1, allCut: false });
  expect((await runAiBudget({ type: 'system', job: 'ai.budget' })).orgsCut).toBe(0);
  const notices = (await pools.root.query(`select user_id, payload from hdn_notifications where kind = 'ai_budget'`)).rows;
  expect(notices).toEqual([{ user_id: f.adminStaff.userId, payload: { percent: 80, orgs: 1 } }]);
  expect(await call()).toEqual({ status: 'limited', limit: 'cutoff' });
  expect((await call({ orgId: f.orgB.orgId, userId: f.bUser.userId })).status).toBe('ok');
  // 100%: помощник отключён для всех, ни одного вызова.
  await pools.root.query(`insert into hda_runs (org_id, purpose, model, cost_usd, outcome) values ($1, 'first_line', 'claude-sonnet-5-5', 3, 'ok')`, [f.orgB.orgId]);
  expect((await runAiBudget({ type: 'system', job: 'ai.budget' })).allCut).toBe(true);
  const calls = stub.calls.length;
  expect(await call({ orgId: f.orgB.orgId, userId: f.bUser.userId })).toEqual({ status: 'limited', limit: 'budget' });
  expect(await call({ purpose: 'translation', orgId: null, userId: null, ticketId: null })).toEqual({ status: 'limited', limit: 'budget' });
  expect(stub.calls).toHaveLength(calls);
  expect((await pools.root.query(`select payload from hdn_notifications where kind = 'ai_budget' order by created_on`)).rows.map((r) => r.payload.percent)).toEqual([80, 100]);
});

test('настройки: только администратор со свежим входом, каждое изменение в журнале аудита; модель вне списка не принимается', async () => {
  const admin = staffCtx(f.adminStaff);
  const form = { enabled: 'on', minScore: '0.02', monthlyBudgetUsd: '50', userDailyLimit: '10', orgDailyLimit: '100', cutoffPercent: '30', triageFieldsOff: ['title'] };
  await expect(saveAiSettings(staffCtx(f.care), form)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(saveAiSettings({ ...admin, freshAuthAt: new Date(Date.now() - 3600_000) }, form)).rejects.toMatchObject({ code: 'stale_session' });
  await expect(saveAiSettings(admin, { ...form, userDailyLimit: '-1' })).rejects.toMatchObject({ code: 'invalid_input' });
  await saveAiSettings(admin, form);
  const view = await aiSettingsView(admin);
  expect(view).toMatchObject({ enabled: true, triageEnabled: false, minScore: 0.02, monthlyBudgetUsd: 50, userDailyLimit: 10, orgDailyLimit: 100, cutoffShare: 0.3, triageFieldsOff: ['title'] });
  const audited = (await pools.root.query(`select object_id from hdc_audit_log where action = 'settings.changed' order by created_on`)).rows.map((r) => r.object_id);
  expect(audited.sort()).toEqual(['ai.cutoff_share', 'ai.enabled', 'ai.min_score', 'ai.monthly_budget_usd', 'ai.org_daily_limit', 'ai.triage_enabled', 'ai.triage_fields_off', 'ai.user_daily_limit']);

  // HDA2, М2: вкладка "Свободные ответы" своим сохранением; общая форма режим тени не трогает.
  expect(view).toMatchObject({ freeMode: 'off', readActions: false, freeShare: 0.25, freeDailyLimit: 600 });
  const { saveAiFreeSettings } = await import('@/modules/hda/api/settings');
  await expect(saveAiFreeSettings(admin, { freeMode: 'shadow', freePercent: '101', freeDailyLimit: '600' })).rejects.toMatchObject({ code: 'invalid_input' });
  await saveAiFreeSettings(admin, { freeMode: 'shadow', freePercent: '10', freeDailyLimit: '300' });
  await saveAiSettings(admin, form);
  expect(await aiSettingsView(admin)).toMatchObject({ freeMode: 'shadow', readActions: false, freeShare: 0.1, freeDailyLimit: 300 });
  await pools.root.query(`delete from hdc_audit_log where object_id in ('ai.free.mode', 'ai.free.share', 'ai.free.daily_limit')`);
  const models = { ...view.effectiveModels, first_line: 'claude-opus-5-5', kb_release_draft: 'claude-haiku-5-5' };
  await expect(saveAiModels({ ...admin, freshAuthAt: new Date(Date.now() - 3600_000) }, models)).rejects.toMatchObject({ code: 'stale_session' });
  await expect(saveAiModels(admin, { ...models, first_line: 'gpt-5' })).rejects.toMatchObject({ code: 'invalid_input' });
  expect(await saveAiModels(admin, models)).toEqual({ changed: true });
  expect(await saveAiModels(admin, models)).toEqual({ changed: false });
  expect((await aiSettingsView(admin)).effectiveModels).toMatchObject({
    first_line: 'claude-opus-5-5',
    kb_release_draft: 'claude-haiku-5-5',
  });
  expect((await pools.root.query(`select count(*)::int as n from hdc_audit_log where object_id = 'ai.models'`)).rows[0].n).toBe(1);
});

test('снять отключение: администратор со свежим входом, с записью в журнал; снятая организация снова получает вызовы', async () => {
  const [{ cutoff_id }] = (await pools.root.query(`insert into hda_org_cutoffs (org_id, month, reason) values ($1, date_trunc('month', now() at time zone 'Asia/Tashkent')::date, 'budget_share') returning cutoff_id`, [f.orgA.orgId])).rows;
  expect(await call()).toEqual({ status: 'limited', limit: 'cutoff' });
  const admin = staffCtx(f.adminStaff);
  expect((await aiSettingsView(admin)).cutoffs).toEqual([expect.objectContaining({ cutoffId: cutoff_id, orgId: f.orgA.orgId, orgName: f.orgA.name })]);
  await expect(liftAiCutoff(staffCtx(f.care), { cutoffId: cutoff_id })).rejects.toMatchObject({ code: 'forbidden' });
  await liftAiCutoff(admin, { cutoffId: cutoff_id });
  expect((await call()).status).toBe('ok');
  expect((await pools.root.query(`select count(*)::int as n from hdc_audit_log where object_id = 'ai.cutoff'`)).rows[0].n).toBe(1);
  // Сотрудник не администратор снять отключение не может и в базе.
  await expect(asActor(pools.app, f.care.actor, (c) => c.query(`update hda_org_cutoffs set lifted_on = now(), lifted_by = $1`, [f.care.userId]))).resolves.toMatchObject({ rowCount: 0 });
});

test('обязательные темы (план M5b, задача 2, решение 17): администратор со свежим входом правит списки, журнал аудита, код ищет по новым словам', async () => {
  const { aiConfig } = await import('@/modules/hda/api/config');
  const { matchRestrictedTopic } = await import('@/modules/hda/topics');
  const { saveRestrictedTopics } = await import('@/modules/hda/api/settings');
  const admin = staffCtx(f.adminStaff);
  expect(matchRestrictedTopic('Нужен акт сверки', (await aiConfig()).restrictedTopics)).toBeNull();
  const form: Record<string, string> = {};
  for (const t of ['payments', 'contract', 'complaint', 'data_change', 'access', 'security', 'legal']) for (const l of ['ru', 'uz', 'en']) form[`${t}.${l}`] = 'оплат';
  form['payments.ru'] = 'акт сверки\nоплат\n\nоплат';
  await expect(saveRestrictedTopics(staffCtx(f.care), form)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(saveRestrictedTopics({ ...admin, freshAuthAt: new Date(Date.now() - 3600_000) }, form)).rejects.toMatchObject({ code: 'stale_session' });
  await expect(saveRestrictedTopics(admin, { ...form, 'legal.en': 'x'.repeat(61) })).rejects.toMatchObject({ code: 'invalid_input' });
  await saveRestrictedTopics(admin, form);
  const lists = (await aiConfig()).restrictedTopics;
  expect(lists.payments.ru).toEqual(['акт сверки', 'оплат']);
  expect(matchRestrictedTopic('Нужен акт сверки', lists)).toBe('payments');
  expect((await pools.root.query(`select count(*)::int as n from hdc_audit_log where object_id = 'ai.restricted_topics'`)).rows[0].n).toBe(1);
});

// Независимая проверка M5b, M10: отключение помощника задачей ai.budget меняет права и пишется в журнал аудита той же
// транзакцией: и отключение организации, и отключение для всех.
test('ai.budget: каждое новое отключение в журнале аудита, повтор задачи записей не добавляет', async () => {
  await setting('ai.monthly_budget_usd', 10);
  await pools.root.query(`insert into hda_runs (org_id, purpose, model, cost_usd, outcome) values ($1, 'first_line', 'claude-sonnet-5-5', 7, 'ok'), ($2, 'first_line', 'claude-sonnet-5-5', 1, 'ok')`, [f.orgA.orgId, f.orgB.orgId]);
  await runAiBudget({ type: 'system', job: 'ai.budget' });
  await pools.root.query(`insert into hda_runs (org_id, purpose, model, cost_usd, outcome) values ($1, 'first_line', 'claude-sonnet-5-5', 3, 'ok')`, [f.orgB.orgId]);
  await runAiBudget({ type: 'system', job: 'ai.budget' });
  await runAiBudget({ type: 'system', job: 'ai.budget' });
  const rows = (await pools.root.query(`select org_id, diff from hdc_audit_log where action = 'settings.changed' and object_id = 'ai.cutoff' order by created_on, audit_id`)).rows;
  // Второй запуск на 100%: организация Б тоже выше доли (4 из 10) и все сразу.
  expect(rows).toEqual([
    { org_id: f.orgA.orgId, diff: { cut: 'budget_share' } },
    { org_id: f.orgB.orgId, diff: { cut: 'budget_share' } },
    { org_id: null, diff: { cut: 'budget_total' } },
  ]);
});

// Волна 7, T6 (ТЗ 14.5): ответы AI-помощника 20 в час на пользователя. Суточный предел из настройки действует дополнительно.
test('предел 20 вызовов первой линии в час на пользователя (ТЗ 14.5): 21-й вызов модель не вызывает, через час счёт начинается заново', async () => {
  await setting('ai.user_daily_limit', 1000);
  await setting('ai.org_daily_limit', 10000);
  for (let i = 0; i < 20; i++) expect((await call({ data: `<ticket>текст ${i}</ticket>` })).status, String(i)).toBe('ok');
  expect(await call({ data: '<ticket>текст 21</ticket>' })).toEqual({ status: 'limited', limit: 'user' });
  expect(stub.calls).toHaveLength(20);
  // Другой пользователь той же организации не задет.
  expect((await call({ userId: f.aAdmin.userId })).status).toBe('ok');
  // Вызовы старше часа в часовой предел не входят.
  await pools.root.query(`begin; set local session_replication_role = replica; update hda_runs set created_on = now() - interval '61 minutes' where user_id = '${f.aUser.userId}'; commit`);
  expect((await call({ data: '<ticket>текст через час</ticket>' })).status).toBe('ok');
});

// Независимая проверка волны 7, находка R6 (решение 0168): строки перевода, записанные на клиента до правки, его
// часовой предел ответов помощника не расходуют.
test('часовой предел пользователя считает ответы помощника, а не переводы его сообщений', async () => {
  await setting('ai.user_daily_limit', 1000);
  await setting('ai.org_daily_limit', 10000);
  await pools.root.query(`insert into hda_runs (org_id, purpose, outcome, user_id) select $1, 'message_translation', 'ok', $2 from generate_series(1, 20)`, [f.orgA.orgId, f.aUser.userId]);
  expect((await call()).status).toBe('ok');
});

// HDA1, часть А (решение 0564): тень свободных ответов со своим пределом и отключением организации, предел организации
// только по целям клиента.

test('тень свободного ответа: отключение организации останавливает её, общий суточный предел 300 она не тратит', async () => {
  await setting('ai.daily_limit', 1);
  await pools.root.query(`insert into hda_runs (org_id, purpose, outcome) select $1, 'free_answer', 'ok' from generate_series(1, 5)`, [f.orgA.orgId]);
  // Пять вызовов тени не съели предел 300 (здесь 1): черновик решения проходит.
  expect((await call({ purpose: 'solution_draft', userId: null, ticketId: null })).status).toBe('ok');
  // Отключение организации по доле бюджета останавливает тень.
  await pools.root.query(`insert into hda_org_cutoffs (org_id, month, reason) values ($1, date_trunc('month', now() at time zone 'Asia/Tashkent')::date, 'budget_share')`, [f.orgA.orgId]);
  expect(await call({ purpose: 'free_answer', userId: null })).toEqual({ status: 'limited', limit: 'cutoff' });
});

test('тень свободного ответа: свой суточный предел 150 на организацию', async () => {
  await pools.root.query(`insert into hda_runs (org_id, purpose, outcome) select $1, 'free_answer', 'ok' from generate_series(1, 149)`, [f.orgA.orgId]);
  expect((await call({ purpose: 'free_answer', userId: null })).status).toBe('ok');
  expect(await call({ purpose: 'free_answer', userId: null, data: '<ticket>другой текст</ticket>' })).toEqual({ status: 'limited', limit: 'org' });
  // Другая организация свой предел не делит.
  expect((await call({ purpose: 'free_answer', userId: null, orgId: f.orgB.orgId, ticketId: f.tickets.bOrg.ticketId })).status).toBe('ok');
});

test('переводы и сводка сотрудника не тратят суточный предел организации для первой линии и считаются на сотрудника', async () => {
  await setting('ai.user_daily_limit', 5);
  await setting('ai.org_daily_limit', 3);
  await pools.root.query(`insert into hda_runs (org_id, purpose, outcome, user_id) select $1, p, 'ok', $2 from unnest(array['message_translation', 'ticket_summary', 'reply_translation', 'reply_translation']) p`, [
    f.orgA.orgId,
    f.l1.userId,
  ]);
  // Четыре вызова сотрудника не остановили первую линию организации (предел 3).
  expect((await call()).status).toBe('ok');
  // Сотрудник упирается в свой предел (5): ещё один перевод проходит, следующий нет.
  expect((await call({ purpose: 'reply_translation', userId: f.l1.userId, data: '<agent_reply>1</agent_reply>' })).status).toBe('ok');
  expect(await call({ purpose: 'reply_translation', userId: f.l1.userId, data: '<agent_reply>2</agent_reply>' })).toEqual({ status: 'limited', limit: 'user' });
});

// HDA1, часть В (решение 0564; находка Г5): предварительный перевод интерфейса командой консоли идёт общим путём:
// строка журнала цели ui_translation без организации и пользователя, месячный предел останавливает перевод.
test('перевод строк интерфейса: строка журнала ui_translation, месячный предел останавливает', async () => {
  stub.respond = (call) => ({ segments: [...call.data.matchAll(/<segment id="([^"]+)">([\s\S]*?)<\/segment>/g)].map((m) => ({ id: m[1], text: `KK:${m[2]}` })) });
  const cli: SystemActor = { type: 'system', job: 'cli' };
  const translate = uiTranslationCall(cli)!;
  const result = await pretranslateMessages({ source: { common: { save: 'Сохранить' } }, from: 'ru', to: 'kk', toName: 'казахский', glossary: [], translate });
  expect(result.messages).toEqual({ common: { save: 'KK:Сохранить' } });
  expect((await pools.root.query(`select purpose, org_id, user_id, outcome from hda_runs`)).rows).toEqual([{ purpose: 'ui_translation', org_id: null, user_id: null, outcome: 'ok' }]);

  await setting('ai.monthly_budget_usd', 1);
  await pools.root.query(`insert into hda_runs (org_id, purpose, model, cost_usd, outcome) values (null, 'ui_translation', 'claude-haiku-5-5', 2, 'ok')`);
  await expect(pretranslateMessages({ source: { common: { save: 'Сохранить' } }, from: 'ru', to: 'kk', toName: 'казахский', glossary: [], translate })).rejects.toMatchObject({ code: 'limited' });
});

// Проверка HDA1 16.12: один запуск перевода интерфейса это до полутора сотен пачек. Суточный предел 300 он не тратит и
// в него не упирается, иначе черновики сотрудников вставали бы до конца суток. Сбой модели даёт код unavailable:
// консоль пишет понятное сообщение и файл не трогает.
test('перевод строк интерфейса: суточный предел 300 не тратит и в него не упирается; сбой модели даёт unavailable', async () => {
  stub.respond = (call) => ({ segments: [...call.data.matchAll(/<segment id="([^"]+)">([\s\S]*?)<\/segment>/g)].map((m) => ({ id: m[1], text: `KK:${m[2]}` })) });
  const translate = uiTranslationCall({ type: 'system', job: 'cli' })!;
  const source = { common: { save: 'Сохранить' } };
  await setting('ai.daily_limit', 1);
  await pools.root.query(`insert into hda_runs (org_id, purpose, outcome) values (null, 'solution_draft', 'ok')`);
  // Суточный предел исчерпан черновиком: перевод интерфейса всё равно идёт.
  expect((await pretranslateMessages({ source, from: 'ru', to: 'kk', toName: 'казахский', glossary: [], translate })).translated).toBe(1);
  // Вызовы перевода интерфейса не тратят суточный предел: без черновика решение снова проходит.
  await pools.root.query(`delete from hda_runs where purpose = 'solution_draft'`);
  await pools.root.query(`insert into hda_runs (org_id, purpose, outcome) select null, 'ui_translation', 'ok' from generate_series(1, 5)`);
  const translator = stub.respond;
  stub.respond = () => ({ ok: true });
  expect((await call({ purpose: 'solution_draft', userId: null, ticketId: null })).status).toBe('ok');
  stub.respond = translator;
  // Модель не ответила: ошибка с кодом unavailable.
  stub.broken = 'not_json';
  await expect(pretranslateMessages({ source, from: 'ru', to: 'kk', toName: 'казахский', glossary: [], translate })).rejects.toMatchObject({ code: 'unavailable' });
});
