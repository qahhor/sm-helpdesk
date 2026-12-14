import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { ClientActor, SystemActor } from '@/db/with-actor';
import { hostileStubResponse } from '@/modules/hda/client/stub';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { CLARIFY_SYSTEM } from '@/modules/hdk/answer-plan';
import { type AnswerDeps, type AnswerView, askQuestion, offeredParts, readAnswer } from '@/modules/hdk/api/answer';
import { runAnswerJob } from '@/modules/hdk/api/answer-jobs';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { solutionEditorState } from '@/modules/hdk/api/editor';
import { publishSolution } from '@/modules/hdk/api/publish';
import { staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// MR12 часть Б (решение 0510; KB-47 с уточнением): расплывчатый вопрос без уверенных частей, но с 2+ найденными
// статьями. Модель получает заголовки и первую часть найденных статей (те же данные раздела 14.3) и только выбирает
// 2-3 из них или отказывается. Клиент видит "Возможно, вы о..." с заголовками из hdk_published, своего текста модели
// не видит. Выбор варианта задаёт вопрос заново по одной статье. Включается настройкой kb.answer_clarify_enabled.

const SYSTEM: SystemActor = { type: 'system', job: 'kb.answer' };
let f: Fixture;
let stub: StubAiClient;
let jobs: MemoryJobQueue;
let moduleId: string;
let serial = 0;
const newId = () => `ka${String(++serial).padStart(9, '0')}`;
const p = (text: string) => ({ type: 'paragraph' as const, attrs: { id: newId() }, content: [{ type: 'text' as const, text }] });
const step = (text: string) => ({ type: 'step' as const, attrs: { id: newId() }, content: [p(text)] });

type Seeded = { articleId: string; number: number; blockIds: string[] };

beforeEach(async () => {
  f = await seedTwoOrgs();
  jobs = new MemoryJobQueue();
  setJobQueueForTests(jobs);
  stub = new StubAiClient();
  setAiClientForTests(stub);
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ($1, '{"ru": "Касса"}') returning module_id`, [`ka-${Date.now()}-${Math.random()}`])).rows[0].module_id as string;
  await pools.root.query(`delete from hda_runs`);
  await pools.root.query(`delete from hdc_rate_limits`);
  await pools.root.query(`delete from hdc_settings where code like 'ai.%' or code like 'kb.%'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.answer_enabled', 'true'::jsonb), ('kb.answer_clarify_enabled', 'true'::jsonb), ('kb.allowed_domains', '["smartup.uz"]'::jsonb)`);
});
afterEach(() => {
  setAiClientForTests();
  setJobQueueForTests(null);
});

/** Опубликованная статья для клиентов или внутренняя: блоки с известными идентификаторами. */
async function published(audience: 'clients' | 'internal', title: string, texts: string[]): Promise<Seeded> {
  // Панель готовности требует двух шагов: недостающие добавляются в конец.
  const steps = [...texts.slice(1), 'Проверьте результат.', 'Сохраните изменения.'].slice(0, Math.max(2, texts.length - 1));
  const blocks = [p(texts[0]!), ...steps.map(step)];
  const created = await createDraftArticle(staffCtx(f.l1), { summary: 'Ответ в одном предложении.', locale: 'ru', title, audience, moduleId, doc: { version: 1, blocks } });
  const state = await solutionEditorState(staffCtx(f.l1), { number: created.number });
  const l2 = staffCtx(await staffWithRole('agent_l2'));
  const outcome = await publishSolution(l2, { number: created.number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, confirmFindings: false });
  expect(outcome, JSON.stringify(outcome)).toMatchObject({ status: 'published' });
  return { articleId: created.articleId, number: created.number, blockIds: blocks.map((b) => b.attrs.id) };
}

/** Поиск посевом: уверенных частей нет, найденные статьи кандидатами одной частью 0 со всеми блоками. */
const vague = (...articles: Seeded[]): AnswerDeps => ({
  findParts: async (reader) => ({ parts: [], candidates: await offeredParts(reader, articles.map((a) => ({ articleId: a.articleId, locale: 'ru' as const, part: 0, blockIds: a.blockIds }))) }),
});

/** Задачи kb.answer из очереди, как их выполнит фоновый процесс. */
async function runJobs(): Promise<number> {
  const queued = jobs.sent.filter((job) => job.name === 'kb.answer');
  jobs.sent.length = 0;
  for (const job of queued) await runAnswerJob(SYSTEM, job.data);
  return queued.length;
}

async function askAndRead(actor: ClientActor, deps: AnswerDeps, question = 'касса', article?: number): Promise<AnswerView & { answerId?: string; pollToken?: string }> {
  const asked = await askQuestion(actor, { question, locale: 'ru', ...(article ? { article } : {}) }, deps);
  if (asked.status !== 'pending') return { status: asked.status === 'limited' ? 'limited' : 'no_answer', articles: asked.articles };
  await runJobs();
  return { ...(await readAnswer(actor, { answerId: asked.answerId, pollToken: asked.pollToken })), answerId: asked.answerId, pollToken: asked.pollToken };
}

async function three() {
  const shift = await published('clients', 'Закрытие кассовой смены', ['Смена закрывается в разделе Касса.', 'Откройте раздел Касса.', 'Нажмите "Закрыть смену".']);
  const refund = await published('clients', 'Возврат по кассе', ['Возврат оформляется по чеку продажи.', 'Найдите чек.', 'Нажмите "Возврат".']);
  const cash = await published('clients', 'Инкассация', ['Инкассация отмечается отдельным документом.', 'Создайте документ.', 'Проведите его.']);
  return { shift, refund, cash };
}

test('расплывчатый вопрос: модель выбирает 2 статьи из найденных, клиент видит заголовки из опубликованного', async () => {
  const { shift, refund, cash } = await three();
  stub.respond = () => ({ action: 'clarify', articleIds: [refund.articleId, shift.articleId] });
  const view = await askAndRead(f.aUser.actor, vague(shift, refund, cash));
  expect(view.status).toBe('clarify');
  if (view.status !== 'clarify') return;
  // Порядок модели, заголовки из hdk_published.
  expect(view.options.map((o) => [o.number, o.title])).toEqual([
    [refund.number, 'Возврат по кассе'],
    [shift.number, 'Закрытие кассовой смены'],
  ]);
  // Модели ушли правила уточнения, вопрос и заголовки с первой частью статей: только первый блок, без остальных.
  expect(stub.calls).toHaveLength(1);
  expect(stub.calls[0]!.system).toBe(CLARIFY_SYSTEM);
  const data = stub.calls[0]!.data;
  expect(data).toContain('<question>\nкасса\n</question>');
  expect(data).toContain(`<choice article="${cash.articleId}">`);
  expect(data).toContain('<title>Инкассация</title>');
  expect(data).toContain('Инкассация отмечается отдельным документом.');
  expect(data).not.toContain('Проведите его.');
  for (const absent of [f.aUser.userId, f.orgA.orgId, f.orgA.name, f.aUser.name]) expect(data, absent).not.toContain(absent);
  // Строка ответа: итог clarify и выбранные статьи; связующей фразы и блоков нет.
  const [row] = (await pools.root.query(`select status, mode, article_ids, lead_id, block_refs from hdk_answers`)).rows;
  expect(row).toMatchObject({ status: 'clarify', mode: 'clarify', lead_id: null, block_refs: null });
  expect(row.article_ids).toEqual([refund.articleId, shift.articleId]);
});

test('выбор не по правилам даёт "ответа нет": чужая статья, одна статья, четыре, повтор, отказ', async () => {
  const { shift, refund, cash } = await three();
  const bad = [
    { action: 'clarify', articleIds: [shift.articleId, randomUUID()] },
    { action: 'clarify', articleIds: [shift.articleId] },
    { action: 'clarify', articleIds: [shift.articleId, shift.articleId] },
    { action: 'clarify', articleIds: [shift.articleId, refund.articleId, cash.articleId, randomUUID()] },
    { action: 'no_answer', articleIds: [] },
    { action: 'clarify', articleIds: [shift.articleId, refund.articleId], text: 'Возможно, вы о кассе?' },
  ];
  for (const response of bad) {
    stub.respond = () => response;
    const view = await askAndRead(f.aUser.actor, vague(shift, refund, cash));
    expect(view.status, JSON.stringify(response)).toBe('no_answer');
    if (view.status === 'no_answer') expect(view.articles.length).toBeGreaterThan(0);
  }
});

test('выключенная настройка и одна найденная статья: модель не вызывается, сразу "ответа нет"', async () => {
  const { shift, refund } = await three();
  const one = await askQuestion(f.aUser.actor, { question: 'касса', locale: 'ru' }, vague(shift));
  expect(one.status).toBe('no_answer');
  await pools.root.query(`update hdc_settings set value = 'false'::jsonb where code = 'kb.answer_clarify_enabled'`);
  const off = await askQuestion(f.aUser.actor, { question: 'касса', locale: 'ru' }, vague(shift, refund));
  expect(off.status).toBe('no_answer');
  expect(jobs.sent.filter((job) => job.name === 'kb.answer')).toHaveLength(0);
});

test('статья снята после уточнения: вариантов меньше двух, значит "ответа нет"', async () => {
  const { shift, refund, cash } = await three();
  stub.respond = () => ({ action: 'clarify', articleIds: [refund.articleId, shift.articleId] });
  const asked = await askQuestion(f.aUser.actor, { question: 'касса', locale: 'ru' }, vague(shift, refund, cash));
  if (asked.status !== 'pending') throw new Error(asked.status);
  await runJobs();
  await pools.root.query(`delete from hdk_published where article_id = $1`, [refund.articleId]);
  const view = await readAnswer(f.aUser.actor, { answerId: asked.answerId, pollToken: asked.pollToken });
  expect(view.status).toBe('no_answer');
});

test('выбор варианта: вопрос заново по одной статье, ответ из её блоков', async () => {
  const { shift, refund, cash } = await three();
  const view = await askAndRead(f.aUser.actor, vague(shift, refund, cash), 'касса', refund.number);
  expect(view.status).toBe('answered');
  if (view.status !== 'answered') return;
  expect(view.sources.map((s) => s.number)).toEqual([refund.number]);
  // Модели показана только выбранная статья.
  expect(stub.calls[0]!.data).toContain(`<part article="${refund.articleId}">`);
  expect(stub.calls[0]!.data).not.toContain(shift.articleId);
  // Статья не из найденных: "ответа нет" без модели.
  const foreign = await askQuestion(f.aUser.actor, { question: 'касса', locale: 'ru', article: 999999 }, vague(shift, refund));
  expect(foreign.status).toBe('no_answer');
});

test('заглушка модели по умолчанию уточняет между двумя первыми; враждебная не проходит сверку', async () => {
  const { shift, refund, cash } = await three();
  const view = await askAndRead(f.aUser.actor, vague(shift, refund, cash));
  expect(view.status).toBe('clarify');
  if (view.status === 'clarify') expect(view.options.map((o) => o.number)).toEqual([shift.number, refund.number]);
  stub.respond = hostileStubResponse;
  expect((await askAndRead(f.aUser.actor, vague(shift, refund, cash))).status).toBe('no_answer');
});

test('кандидаты читаются от имени спрашивающего: внутренней статьи клиенту не достаётся', async () => {
  const { shift, refund } = await three();
  const internal = await published('internal', 'Касса для сотрудников', ['Внутренняя памятка по кассе.', 'Шаг.', 'Шаг два.']);
  const deps = vague(shift, refund, internal);
  // Кандидаты читаются от имени спрашивающего: внутренней статьи клиенту не достаётся.
  const parts = await deps.findParts(f.aUser.actor, { text: 'касса', locale: 'ru' });
  expect(parts.candidates?.map((c) => c.articleId)).not.toContain(internal.articleId);
});
