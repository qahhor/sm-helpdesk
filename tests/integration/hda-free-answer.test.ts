import { afterEach, beforeEach, expect, test } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { cleanupFreeAnswers, freeAnswerView, markFreeAnswer, runFreeAnswerJob } from '@/modules/hda/api/free-answer';
import { runFirstLine } from '@/modules/hda/first-line/run';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { solutionEditorState } from '@/modules/hdk/api/editor';
import { publishSolution } from '@/modules/hdk/api/publish';
import { runIndexJob } from '@/modules/hdk/api/search-jobs';
import { setEmbedderForTests } from '@/modules/hdk/embeddings';
import { createStubEmbedder } from '@/modules/hdk/embeddings/stub';
import { createTicket } from '@/modules/hdt/api';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Свободные ответы помощника в режиме "тень" (решение 0450, план HG1, шаг HG1-3). Клиент получает обычный ответ первой
// линии и не видит свободного ответа; в модель уходит только перечень 14.3; ответ проверяет код; враждебный ответ не
// проходит проверку; сотрудник отмечает ответ с записью в журнал аудита; строки старше 90 дней удаляются.

const SYSTEM: SystemActor = { type: 'system', job: 'ai.first_line' };
const FREE: SystemActor = { type: 'system', job: 'ai.free_answer' };
const INDEX: SystemActor = { type: 'system', job: 'kb.index' };
let f: Fixture;
let stub: StubAiClient;
let jobs: MemoryJobQueue;
let serial = 0;
let moduleId: string;
const newId = () => `fa${String(++serial).padStart(9, '0')}`;
const p = (text: string) => ({ type: 'paragraph' as const, attrs: { id: newId() }, content: [{ type: 'text' as const, text }] });
const step = (text: string) => ({ type: 'step' as const, attrs: { id: newId() }, content: [p(text)] });

beforeEach(async () => {
  f = await seedTwoOrgs();
  jobs = new MemoryJobQueue();
  setJobQueueForTests(jobs);
  setEmbedderForTests(createStubEmbedder());
  stub = new StubAiClient();
  setAiClientForTests(stub);
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('fa-${Date.now()}-${Math.random()}', '{"ru": "Заказы"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`delete from hdk_search_documents`);
  await pools.root.query(`delete from hda_free_answers`);
  await pools.root.query(`delete from hda_runs`);
  await pools.root.query(`delete from hdc_rate_limits`);
  await pools.root.query(`delete from hdc_settings where code like 'ai.%' or code = 'kb.allowed_domains'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('ai.enabled', 'true'::jsonb), ('kb.allowed_domains', '["smartup.uz"]'::jsonb)`);
});
afterEach(() => {
  setAiClientForTests();
  setJobQueueForTests(null);
  setEmbedderForTests(null);
});

async function solution(title: string, what: string, steps: string[]) {
  const created = await createDraftArticle(staffCtx(f.l1), { summary: 'Ответ в одном предложении.', locale: 'ru', title, audience: 'clients', moduleId, doc: { version: 1, blocks: [p(what), ...steps.map(step)] } });
  const l2 = staffCtx(await staffWithRole('agent_l2'));
  const state = await solutionEditorState(staffCtx(f.l1), { number: created.number });
  const outcome = await publishSolution(l2, { number: created.number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, confirmFindings: false });
  expect(outcome.status).toBe('published');
  await runIndexJob(INDEX, { articleId: created.articleId });
  return created;
}
const STOCK = () => solution('Заказ не сохраняется: нет остатка на складе', 'При сохранении заказа выходит ошибка о нехватке остатка на складе', ['Откройте Склад и проверьте остаток товара']);
const STOCK_TEXT = 'При сохранении заказа ошибка: нет остатка на складе';

async function ticket(description: string) {
  const { number } = await createTicket(await clientCtx(f.aUser), { description, type: 'bug', impact: 'minor', locale: 'ru' });
  const ticketId = (await pools.root.query(`select ticket_id from hdt_tickets where number = $1`, [number])).rows[0].ticket_id as string;
  return { number, ticketId };
}
const shadow = () => pools.root.query(`insert into hdc_settings (code, value) values ('ai.free.mode', '"shadow"'::jsonb)`);
const freeJobs = () => jobs.sent.filter((j) => j.name === 'ai.free_answer');
const rows = () => pools.root.query(`select status, mode, locale, answer_text, sources, issues, run_id, verdict from hda_free_answers order by created_on`).then((r) => r.rows);

test('режим выключен по умолчанию: первая линия не ставит задания свободного ответа', async () => {
  await STOCK();
  const { ticketId } = await ticket(STOCK_TEXT);
  expect(await runFirstLine(SYSTEM, ticketId)).toMatchObject({ status: 'answered' });
  expect(freeJobs()).toEqual([]);
});

test('тень: клиент получает обычный ответ, свободный ответ проверен кодом, в модель только перечень 14.3, клиент строки не видит', async () => {
  const s = await STOCK();
  await shadow();
  const author = (await pools.root.query(`select email, name from auth."user" where id = $1`, [f.aUser.userId])).rows[0];
  const { ticketId } = await ticket(`${STOCK_TEXT}. Пишет ${author.name} из ${f.orgA.name}, ${author.email}, тел. +998 90 123 45 67`);
  await pools.root.query(`insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal) values ($1, $2, $3, 'staff', 'ЗАМЕТКА-СЕКРЕТ', true)`, [f.orgA.orgId, ticketId, f.l1.userId]);

  // Первая линия как прежде: ответ решением; задание тени с найденной статьёй.
  expect(await runFirstLine(SYSTEM, ticketId)).toEqual({ status: 'answered', articleId: s.articleId });
  expect(freeJobs().map((j) => j.data)).toEqual([{ ticketId, locale: 'ru', articles: expect.stringMatching(new RegExp(`^${s.number}:ru:\\d*$`)), queuedOn: expect.any(String) }]);

  stub.calls.length = 0;
  expect(await runFreeAnswerJob(FREE, freeJobs()[0]!.data)).toBe('passed');
  const sent = stub.calls[0]!;
  expect(sent.model).toBe('claude-sonnet-5-5');
  expect(sent.data).toContain('<source ref="1">');
  expect(sent.data).toContain('Язык ответа: русский');
  for (const forbidden of ['ЗАМЕТКА-СЕКРЕТ', author.email, author.name, f.orgA.name, '123 45 67']) expect(sent.data, forbidden).not.toContain(forbidden);
  const [saved] = await rows();
  expect(saved).toMatchObject({ status: 'passed', mode: 'shadow', locale: 'ru', answer_text: 'При сохранении заказа выходит ошибка о нехватке остатка на складе [1]', issues: [], verdict: null });
  expect(saved.sources).toEqual([{ ref: 1, kind: 'solution', id: s.articleId, number: s.number, title: 'Заказ не сохраняется: нет остатка на складе' }]);
  // Журнал вызовов: своя цель, пределы клиента не расходуются, текста нет.
  const run = (await pools.root.query(`select purpose, user_id from hda_runs where run_id = $1`, [saved.run_id])).rows[0];
  expect(run).toEqual({ purpose: 'free_answer', user_id: null });

  // Клиенту в переписку ничего не ушло, строки он не видит.
  const aiMessages = (await pools.root.query(`select count(*)::int as n from hdt_ticket_messages where ticket_id = $1 and author_type = 'ai'`, [ticketId])).rows[0].n;
  expect(aiMessages).toBe(1);
  const client = await clientCtx(f.aUser);
  expect((await asActor(pools.app, client.actor, (c) => c.query(`select 1 from hda_free_answers`))).rows).toEqual([]);

  // Сотрудник видит ответ и отмечает его; отметка в журнале аудита.
  const view = await freeAnswerView(staffCtx(f.l1), { ticketId });
  expect(view).toMatchObject({ status: 'passed', text: 'При сохранении заказа выходит ошибка о нехватке остатка на складе [1]', verdict: null });
  await markFreeAnswer(staffCtx(f.l1), { freeAnswerId: view!.freeAnswerId, verdict: 'correct' });
  expect((await rows())[0].verdict).toBe('correct');
  const audit = (await pools.root.query(`select actor_id, diff from hdc_audit_log where action = 'ticket.free_answer_marked' and object_id = $1`, [ticketId])).rows;
  expect(audit).toEqual([{ actor_id: f.l1.userId, diff: { freeAnswerId: view!.freeAnswerId, verdict: 'correct' } }]);
});

test('враждебный ответ модели: выдуманное число, контакт и обещание не проходят проверку кодом', async () => {
  await STOCK();
  await shadow();
  const { ticketId } = await ticket(STOCK_TEXT);
  await runFirstLine(SYSTEM, ticketId);
  setAiClientForTests(new StubAiClient(() => ({ answerable: true, text: 'Мы точно исправим это за 2 дня, звоните +998 90 123 45 67 [1].\n\nА ещё перезапустите сервер.' })));
  expect(await runFreeAnswerJob(FREE, freeJobs()[0]!.data)).toBe('rejected');
  const [saved] = await rows();
  expect(saved.status).toBe('rejected');
  expect(saved.issues.map((i: { kind: string }) => i.kind)).toEqual(expect.arrayContaining(['uncited_paragraph', 'number', 'contact', 'promise']));
  const view = await freeAnswerView(staffCtx(f.l1), { ticketId });
  expect(view?.status).toBe('rejected');
});

test('модель не нашла ответа: строка declined без текста, отметить её нельзя', async () => {
  await STOCK();
  await shadow();
  const { ticketId } = await ticket(STOCK_TEXT);
  await runFirstLine(SYSTEM, ticketId);
  setAiClientForTests(new StubAiClient(() => ({ answerable: false, text: '' })));
  expect(await runFreeAnswerJob(FREE, freeJobs()[0]!.data)).toBe('declined');
  const view = await freeAnswerView(staffCtx(f.l1), { ticketId });
  expect(view).toMatchObject({ status: 'declined', text: null });
  await expect(markFreeAnswer(staffCtx(f.l1), { freeAnswerId: view!.freeAnswerId, verdict: 'wrong' })).rejects.toMatchObject({ code: 'not_found' });
});

test('без режима, без AI-обработки организации и с ролью без права: ничего не уходит и не видно', async () => {
  await STOCK();
  await shadow();
  const { ticketId } = await ticket(STOCK_TEXT);
  await runFirstLine(SYSTEM, ticketId);
  const data = freeJobs()[0]!.data;
  stub.calls.length = 0;
  await pools.root.query(`update hdu_organizations set is_ai_enabled = false where org_id = $1`, [f.orgA.orgId]);
  expect(await runFreeAnswerJob(FREE, data)).toBe('skipped');
  await pools.root.query(`update hdu_organizations set is_ai_enabled = true, ai_consent_on = current_date, ai_consent_ref = 'Тестовое согласие ' || clock_timestamp()::text where org_id = $1`, [f.orgA.orgId]);
  await pools.root.query(`delete from hdc_settings where code = 'ai.free.mode'`);
  expect(await runFreeAnswerJob(FREE, data)).toBe('skipped');
  expect(stub.calls).toEqual([]);
  expect(await rows()).toEqual([]);
  // Сотрудник продукта обращения не ведёт: свободного ответа не видит и отметить не может.
  const product = staffCtx(await staffWithRole('product'));
  expect(await freeAnswerView(product, { ticketId })).toBeNull();
  await expect(markFreeAnswer(product, { freeAnswerId: '00000000-0000-0000-0000-000000000000', verdict: 'correct' })).rejects.toMatchObject({ code: 'forbidden' });
});

test('строки старше 90 дней удаляет фоновый процесс', async () => {
  await STOCK();
  await shadow();
  const { ticketId } = await ticket(STOCK_TEXT);
  await runFirstLine(SYSTEM, ticketId);
  await runFreeAnswerJob(FREE, freeJobs()[0]!.data);
  expect(await cleanupFreeAnswers(FREE)).toBe(0);
  const c = await pools.root.connect();
  try {
    await c.query(`set session_replication_role = replica`);
    await c.query(`update hda_free_answers set created_on = now() - interval '91 days'`);
  } finally {
    await c.query(`set session_replication_role = origin`);
    c.release();
  }
  expect(await cleanupFreeAnswers(FREE)).toBe(1);
  expect(await rows()).toEqual([]);
});

test('тень (HDA1, часть А): на повтор текста задания нет; старое задание и закрытое обращение пропускаются', async () => {
  await STOCK();
  await shadow();
  const first = await ticket(STOCK_TEXT);
  await runFirstLine(SYSTEM, first.ticketId);
  expect(freeJobs()).toHaveLength(1);
  // Тот же текст в той же организации за сутки: первая линия повторяет прошлый выбор, тень не ставится.
  const second = await ticket(STOCK_TEXT);
  await runFirstLine(SYSTEM, second.ticketId);
  expect(freeJobs()).toHaveLength(1);

  const data = freeJobs()[0]!.data as Record<string, unknown>;
  stub.calls.length = 0;
  // Задание пролежало в очереди дольше 10 минут: ответ считался бы по устаревшему обращению.
  expect(await runFreeAnswerJob(FREE, { ...data, queuedOn: new Date(Date.now() - 11 * 60_000).toISOString() })).toBe('skipped');
  // Обращение закрыли (или слили), пока задание ждало.
  await pools.root.query(`update hdt_tickets set status = 'closed', closed_on = now(), resolved_on = now(), resolution_type = 'duplicate' where ticket_id = $1`, [first.ticketId]);
  expect(await runFreeAnswerJob(FREE, data)).toBe('skipped');
  expect(stub.calls).toEqual([]);
});
