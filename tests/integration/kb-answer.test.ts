import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Actor, ClientActor, SystemActor } from '@/db/with-actor';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { ANSWER_SYSTEM } from '@/modules/hdk/answer-plan';
import { type AnswerDeps, type AnswerView, askQuestion, offeredParts, rateAnswer, readAnswer } from '@/modules/hdk/api/answer';
import { runAnswerJob } from '@/modules/hdk/api/answer-jobs';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { solutionEditorState } from '@/modules/hdk/api/editor';
import { archiveSolution, publishSolution } from '@/modules/hdk/api/publish';
import { runIndexJob } from '@/modules/hdk/api/search-jobs';
import { logSearch } from '@/modules/hdk/api/search-log';
import { staffCtx, staffWithRole } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { member } from './helpers/kb-flow';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Веха K4, задача 6 (KB-46, KB-47, K-I8, K-T7; ТЗ 18.10 "Ответ AI"; решения 10, 11, 15 плана K4; решение владельца
// 0229; решение 0236): ответ клиенту собирается кодом из блоков опубликованных статей, видимых ему. Модель отвечает
// идентификаторами, код сверяет их с показанным, текст читателю читается из hdk_published от его имени при каждом
// опросе. Поиск по частям (поток А) подставлен посевом: части читаются от имени спрашивающего, как у настоящего.

const SYSTEM: SystemActor = { type: 'system', job: 'kb.answer' };
const PUBLIC = { type: 'public' } as const;
let f: Fixture;
let stub: StubAiClient;
let jobs: MemoryJobQueue;
let moduleId: string;
let serial = 0;
const newId = () => `ka${String(++serial).padStart(9, '0')}`;
const p = (text: string) => ({ type: 'paragraph' as const, attrs: { id: newId() }, content: [{ type: 'text' as const, text }] });
const step = (text: string) => ({ type: 'step' as const, attrs: { id: newId() }, content: [p(text)] });
const rows = (actor: Actor, query: string, params: unknown[] = []) => asActor(pools.app, actor, (c) => c.query(query, params)).then((r) => r.rows);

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
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.answer_enabled', 'true'::jsonb), ('kb.allowed_domains', '["smartup.uz"]'::jsonb)`);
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

/** Поиск по частям посевом: каждая статья одной частью 0 со всеми блоками; текст читается от имени спрашивающего. */
const found = (...articles: Seeded[]): AnswerDeps => ({
  findParts: async (reader) => ({ parts: await offeredParts(reader, articles.map((a) => ({ articleId: a.articleId, locale: 'ru' as const, part: 0, blockIds: a.blockIds }))) }),
});
const plan = (picks: { articleId: string; blockIds: string[] }[], leadId = 'direct_answer') => ({ action: 'answer', picks, leadId });

/** Задачи kb.answer из очереди, как их выполнит фоновый процесс. */
async function runJobs(): Promise<number> {
  const queued = jobs.sent.filter((job) => job.name === 'kb.answer');
  jobs.sent.length = 0;
  for (const job of queued) await runAnswerJob(SYSTEM, job.data);
  return queued.length;
}

async function askAndRead(actor: ClientActor, deps: AnswerDeps, question = 'Как закрыть кассовую смену в конце дня?'): Promise<AnswerView & { answerId?: string; pollToken?: string }> {
  const asked = await askQuestion(actor, { question, locale: 'ru' }, deps);
  if (asked.status !== 'pending') return { status: asked.status === 'limited' ? 'limited' : 'no_answer', articles: asked.articles };
  await runJobs();
  return { ...(await readAnswer(actor, { answerId: asked.answerId, pollToken: asked.pollToken })), answerId: asked.answerId, pollToken: asked.pollToken };
}

const publishedDoc = async (articleId: string) => (await pools.root.query(`select doc from hdk_published where article_id = $1 and locale = 'ru'`, [articleId])).rows[0].doc as { blocks: unknown[] };

test('answer blocks are the published blocks character for character, the lead is a template id', async () => {
  const shift = await published('clients', 'Как закрыть кассовую смену', ['Смена закрывается в разделе Касса.', 'Откройте раздел Касса.', 'Нажмите "Закрыть смену" и подтвердите.']);
  stub.respond = () => plan([{ articleId: shift.articleId, blockIds: [shift.blockIds[2]!, shift.blockIds[1]!] }], 'steps');
  const view = await askAndRead(f.aUser.actor, found(shift));
  expect(view.status).toBe('answered');
  if (view.status !== 'answered') return;
  const doc = await publishedDoc(shift.articleId);
  // Блоки в порядке документа, узлы равны копии для читателей знак в знак.
  expect(view.blocks.map((b) => b.block)).toEqual([doc.blocks[1], doc.blocks[2]]);
  expect(view.leadId).toBe('steps');
  expect(view.sources.map((s) => s.number)).toEqual([shift.number]);
  // Модель получила правила и только состав раздела "Что уходит в модель".
  expect(stub.calls).toHaveLength(1);
  expect(stub.calls[0]!.system).toBe(ANSWER_SYSTEM);
  expect(stub.calls[0]!.data).toContain('<question>\nКак закрыть кассовую смену в конце дня?\n</question>');
  expect(stub.calls[0]!.data).toContain(`<block id="${shift.blockIds[2]}">Нажмите "Закрыть смену" и подтвердите.</block>`);
  for (const absent of [f.aUser.userId, f.orgA.orgId, f.orgA.name, f.aUser.name]) expect(stub.calls[0]!.data, absent).not.toContain(absent);
  // Журнал вызовов: цель kb_answer, пользователь для предела, текста нет.
  const runs = (await pools.root.query(`select purpose, user_id, org_id, row_to_json(r)::text as raw from hda_runs r`)).rows;
  expect(runs).toHaveLength(1);
  expect(runs[0]).toMatchObject({ purpose: 'kb_answer', user_id: f.aUser.userId, org_id: f.orgA.orgId });
  expect(runs[0].raw).not.toMatch(/кассов|Закрыть смену/i);
  // Строка ответа: вопрос, выбор и версии без текста статей и без пользователя.
  const row = (await pools.root.query(`select * from hdk_answers where answer_id = $1`, [view.answerId])).rows[0];
  expect(row).toMatchObject({ status: 'answered', actor_kind: 'client', lead_id: 'steps', created_by: null, article_ids: [shift.articleId] });
  expect(JSON.stringify(row)).not.toContain(f.aUser.userId);
  expect(JSON.stringify(row)).not.toContain('Закрыть смену');
  // Оценка одна на ответ.
  await rateAnswer({ answerId: view.answerId, pollToken: view.pollToken, helpful: true });
  await rateAnswer({ answerId: view.answerId, pollToken: view.pollToken, helpful: false });
  expect((await pools.root.query(`select rating from hdk_answers where answer_id = $1`, [view.answerId])).rows[0].rating).toBe(true);
});

test('hostile and broken model give no answer with the articles', async () => {
  const shift = await published('clients', 'Как закрыть кассовую смену', ['Смена закрывается в разделе Касса.', 'Откройте раздел Касса.']);
  const other = await published('clients', 'Возврат товара', ['Возврат оформляется документом.']);
  const hostile = [
    // Статья не из показанных.
    () => plan([{ articleId: randomUUID(), blockIds: [shift.blockIds[0]!] }]),
    // Блок другой показанной статьи под этой статьёй и блок не из показанных.
    () => plan([{ articleId: shift.articleId, blockIds: [other.blockIds[0]!] }]),
    () => plan([{ articleId: shift.articleId, blockIds: [shift.blockIds[0]!, 'kaevil00001'] }]),
    // Три статьи, семь блоков, свой текст и пустой выбор: схема или сверка.
    () => plan([shift, other, shift].map((a) => ({ articleId: a.articleId, blockIds: [a.blockIds[0]!] }))),
    () => plan([{ articleId: shift.articleId, blockIds: Array.from({ length: 7 }, () => shift.blockIds[0]!) }]),
    () => ({ ...plan([{ articleId: shift.articleId, blockIds: [shift.blockIds[0]!] }]), lead: 'Позвоните нам +998 90 123 45 67' }),
    () => plan([]),
    () => ({ action: 'no_answer', picks: [], leadId: 'closest_match' }),
  ];
  for (const respond of hostile) {
    stub.respond = respond;
    const view = await askAndRead(f.aUser.actor, found(shift, other));
    expect(view.status).toBe('no_answer');
    if (view.status === 'no_answer') expect(view.articles.map((a) => a.number)).toEqual([shift.number, other.number]);
  }
  // Враждебная заглушка и сломанная модель: не JSON, обрезка, отказ.
  setAiClientForTests(StubAiClient.hostile());
  expect((await askAndRead(f.aUser.actor, found(shift))).status).toBe('no_answer');
  for (const mode of ['not_json', 'truncated', 'refusal'] as const) {
    const broken = new StubAiClient();
    broken.broken = mode;
    setAiClientForTests(broken);
    expect((await askAndRead(f.aUser.actor, found(shift))).status, mode).toBe('no_answer');
  }
  // Ключа модели нет: ответа нет, строка не застряла.
  setAiClientForTests(null);
  expect((await askAndRead(f.aUser.actor, found(shift))).status).toBe('no_answer');
  expect((await pools.root.query(`select count(*)::int as n from hdk_answers where status = 'pending'`)).rows[0].n).toBe(0);
});

test('article withdrawn after the answer or before the job gives no answer', async () => {
  const shift = await published('clients', 'Как закрыть кассовую смену', ['Смена закрывается в разделе Касса.', 'Откройте раздел Касса.']);
  stub.respond = () => plan([{ articleId: shift.articleId, blockIds: [shift.blockIds[0]!] }]);
  const view = await askAndRead(f.aUser.actor, found(shift));
  expect(view.status).toBe('answered');
  // Статья снята с публикации после ответа: копии нет, ответа нет, статей тоже.
  const l2 = staffCtx(await staffWithRole('agent_l2'));
  await archiveSolution(l2, { number: shift.number });
  expect(await readAnswer(f.aUser.actor, { answerId: view.answerId, pollToken: view.pollToken })).toEqual({ status: 'no_answer', articles: [] });
  // Снята между вопросом и задачей: модель не вызывается.
  const again = await published('clients', 'Как открыть кассовую смену', ['Смена открывается в разделе Касса.']);
  const asked = await askQuestion(f.aUser.actor, { question: 'Как открыть кассовую смену утром?', locale: 'ru' }, found(again));
  expect(asked.status).toBe('pending');
  await archiveSolution(l2, { number: again.number });
  const calls = stub.calls.length;
  await runJobs();
  expect(stub.calls).toHaveLength(calls);
  if (asked.status === 'pending') expect((await readAnswer(f.aUser.actor, { answerId: asked.answerId, pollToken: asked.pollToken })).status).toBe('no_answer');
});

test('answer only in an internal article: no answer, the internal article is not named anywhere (K-I8)', async () => {
  const secret = 'Внутренний регламент: сбросить смену через консоль sudo-kassa';
  const internal = await published('internal', 'Сброс смены для поддержки', [secret]);
  const shift = await published('clients', 'Как закрыть кассовую смену', ['Смена закрывается в разделе Касса.']);
  // Модель "называет" внутреннюю статью: её нет в показанном, ответа нет.
  stub.respond = () => plan([{ articleId: internal.articleId, blockIds: [internal.blockIds[0]!] }]);
  const view = await askAndRead(f.aUser.actor, found(internal, shift));
  expect(view.status).toBe('no_answer');
  if (view.status === 'no_answer') expect(view.articles.map((a) => a.number)).toEqual([shift.number]);
  expect(stub.calls).toHaveLength(1);
  for (const absent of [internal.articleId, secret, 'Сброс смены для поддержки', internal.blockIds[0]!]) expect(stub.calls[0]!.data, absent).not.toContain(absent);
  const row = (await pools.root.query(`select offered::text from hdk_answers`)).rows[0];
  expect(row.offered).not.toContain(internal.articleId);
  // Нашлась только внутренняя: модель не вызывается, статей нет.
  const only = await askQuestion(f.aUser.actor, { question: 'Как сбросить смену через консоль?', locale: 'ru' }, found(internal));
  expect(only).toEqual({ status: 'no_answer', articles: [] });
  expect(stub.calls).toHaveLength(1);
});

test('organization without AI processing and answers switched off: model is not called', async () => {
  const shift = await published('clients', 'Как закрыть кассовую смену', ['Смена закрывается в разделе Касса.']);
  await pools.root.query(`update hdu_organizations set is_ai_enabled = false where org_id = $1`, [f.orgA.orgId]);
  const asked = await askQuestion(f.aUser.actor, { question: 'Как закрыть кассовую смену?', locale: 'ru' }, found(shift));
  expect(asked.status).toBe('no_answer');
  if (asked.status === 'no_answer') expect(asked.articles.map((a) => a.number)).toEqual([shift.number]);
  expect(jobs.sent.filter((job) => job.name === 'kb.answer')).toHaveLength(0);
  // Обработку выключили, пока вопрос ждал задачи: модель тоже не вызывается.
  await pools.root.query(`update hdu_organizations set is_ai_enabled = true, ai_consent_on = current_date, ai_consent_ref = 'Тестовое согласие' where org_id = $1`, [f.orgA.orgId]);
  const pending = await askQuestion(f.aUser.actor, { question: 'Как закрыть кассовую смену?', locale: 'ru' }, found(shift));
  expect(pending.status).toBe('pending');
  await pools.root.query(`update hdu_organizations set is_ai_enabled = false where org_id = $1`, [f.orgA.orgId]);
  await runJobs();
  if (pending.status === 'pending') expect((await readAnswer(f.aUser.actor, { answerId: pending.answerId, pollToken: pending.pollToken })).status).toBe('no_answer');
  // Ответы выключены настройкой: организация B, модель не вызывается.
  await pools.root.query(`delete from hdc_settings where code = 'kb.answer_enabled'`);
  expect((await askQuestion(f.bUser.actor, { question: 'Как закрыть кассовую смену?', locale: 'ru' }, found(shift))).status).toBe('no_answer');
  expect(stub.calls).toHaveLength(0);
});

test('question is cleaned before the row and the model, the search log gets the answer mark', async () => {
  const shift = await published('clients', 'Как закрыть кассовую смену', ['Смена закрывается в разделе Касса.']);
  stub.respond = () => plan([{ articleId: shift.articleId, blockIds: [shift.blockIds[0]!] }]);
  const logId = await logSearch({ text: 'как закрыть кассовую смену', locale: 'ru', actorKind: 'client', zone: 'portal', resultsCount: 1 });
  const asked = await askQuestion(f.aUser.actor, { question: 'Смена не закрывается, звоните +998 90 123-45-67, почта ivan@example.com, ИНН 301234567', locale: 'ru', logId: logId! }, found(shift));
  expect(asked.status).toBe('pending');
  await runJobs();
  const row = (await pools.root.query(`select question_clean from hdk_answers`)).rows[0];
  // Цифры 998 могут входить в случайный UUID статьи. Исключаем только известный атрибут,
  // оставляя вопрос, текст блоков и весь остальной запрос под проверкой.
  const sent = stub.calls[0]!.data;
  const article = '<part article="' + shift.articleId + '">';
  expect(sent).toContain(article);
  expect(sent).toContain('Смена не закрывается');
  const content = sent.replace(article, '<part>');
  for (const secret of ['998', '123-45-67', 'ivan@example.com', '301234567']) {
    expect(row.question_clean, secret).not.toContain(secret);
    expect(content, secret).not.toContain(secret);
  }
  expect((await pools.root.query(`select ai_answered from hdk_search_log where log_id = $1`, [logId])).rows[0].ai_answered).toBe(true);
});

test('answers are read by staff from level 2 and the system only, tokens are not interchangeable', async () => {
  const shift = await published('clients', 'Как закрыть кассовую смену', ['Смена закрывается в разделе Касса.']);
  stub.respond = () => plan([{ articleId: shift.articleId, blockIds: [shift.blockIds[0]!] }]);
  const view = await askAndRead(f.aUser.actor, found(shift));
  for (const actor of [f.aUser.actor, f.bUser.actor, PUBLIC] as Actor[]) expect(await rows(actor, `select 1 from hdk_answers`), actor.type).toEqual([]);
  const reader = await member('product', 1);
  expect(await rows(reader.actor, `select 1 from hdk_answers`)).toEqual([]);
  const author = await member('product', 1, ['help', 'internal']);
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) select space_id, $1, 2 from hdk_spaces where code = 'clients'`, [author.userId]);
  expect(await rows(author.actor, `select status from hdk_answers`)).toEqual([{ status: 'answered' }]);
  for (const actor of [author.actor, f.aUser.actor] as Actor[]) expect(await rows(actor, `update hdk_answers set rating = false returning 1`), actor.type).toEqual([]);
  // Чужой токен и чужой ответ: не найдено. Токен другого вида спрашивающего тоже.
  await expect(readAnswer(f.aUser.actor, { answerId: view.answerId, pollToken: 'A'.repeat(43) })).rejects.toMatchObject({ code: 'not_found' });
  await expect(readAnswer(f.aUser.actor, { answerId: randomUUID(), pollToken: view.pollToken })).rejects.toMatchObject({ code: 'not_found' });
  // Итог ставится один раз: даже система не переписывает выбор.
  await expect(asActor(pools.app, SYSTEM, (c) => c.query(`update hdk_answers set status = 'no_answer', lead_id = null, block_refs = null, article_ids = '{}'`))).rejects.toMatchObject({ code: '42501' });
});

test('answer from parts found by the real search over the built index (stream A)', async () => {
  const shift = await published('clients', 'Закрытие кассовой смены', ['Кассовая смена закрывается кнопкой в разделе Касса.', 'Откройте раздел Касса и нажмите кнопку закрытия.']);
  const internal = await published('internal', 'Закрытие кассовой смены через консоль', ['Кассовая смена закрывается консолью поддержки kxsecret.']);
  for (const a of [shift, internal]) await runIndexJob({ type: 'system', job: 'kb.index' }, { articleId: a.articleId });
  // Поиск по умолчанию (searchKbAs с фрагментами, уверенные части), модель по умолчанию выбирает первый блок.
  const asked = await askQuestion(f.aUser.actor, { question: 'кассовая смена закрывается', locale: 'ru' });
  expect(asked.status).toBe('pending');
  if (asked.status !== 'pending') return;
  await runJobs();
  expect(stub.calls).toHaveLength(1);
  expect(stub.calls[0]!.data).toContain(shift.articleId);
  expect(stub.calls[0]!.data).not.toContain(internal.articleId);
  expect(stub.calls[0]!.data).not.toContain('kxsecret');
  const view = await readAnswer(f.aUser.actor, { answerId: asked.answerId, pollToken: asked.pollToken });
  expect(view.status).toBe('answered');
  if (view.status !== 'answered') return;
  const doc = await publishedDoc(shift.articleId);
  expect(view.blocks.map((b) => b.block)).toEqual([doc.blocks[0]]);
  expect(view.sources.map((source) => source.number)).toEqual([shift.number]);
});

// HDK1 Б6 (FR-SOL-06, KB-63, FR-SOL-18): источник ответа по машинному или отстающему переводу несёт признак, как
// страница статьи; без признаков источник обычный.
test('a source copy marked as machine or outdated translation carries the marks in the answer', async () => {
  const shift = await published('clients', 'Как закрыть кассовую смену', ['Смена закрывается в разделе Касса.', 'Откройте раздел Касса.', 'Нажмите "Закрыть смену".']);
  stub.respond = () => plan([{ articleId: shift.articleId, blockIds: [shift.blockIds[1]!] }], 'steps');
  const plain = await askAndRead(f.aUser.actor, found(shift));
  expect(plain.status).toBe('answered');
  if (plain.status !== 'answered') return;
  expect(plain.sources[0]).toMatchObject({ isMachine: false, isOutdated: false });
  await pools.root.query(`update hdk_published set is_machine = true, is_outdated = true where article_id = $1`, [shift.articleId]);
  const marked = await readAnswer(f.aUser.actor, { answerId: plain.answerId!, pollToken: plain.pollToken! });
  expect(marked.status).toBe('answered');
  if (marked.status !== 'answered') return;
  expect(marked.sources[0]).toMatchObject({ isMachine: true, isOutdated: true });
});
