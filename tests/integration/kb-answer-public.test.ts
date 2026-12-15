import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { runAiBudget } from '@/modules/hda/api/budget';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { type AnswerDeps, askQuestion, offeredParts, readAnswer } from '@/modules/hdk/api/answer';
import { runAnswerJob } from '@/modules/hdk/api/answer-jobs';
import { publicAskQuestion, publicReadAnswer, publicSearchKb } from '@/modules/hdk/api/public';
import { runIndexJob } from '@/modules/hdk/api/search-jobs';
import { setBotCheckForTests } from '@/security/bot-check';
import { pools } from './helpers/db';
import type { Draft } from './helpers/kb-flow';
import { article, docWith, type ReaderStaff, readerStaff, republish } from './helpers/kb-reader';
import { seedTwoOrgs } from './isolation/fixture';

// Веха K4, задача 7 (KB-14, KB-48, K-T8; решения 12 и 14 плана K4; решение 0236): защита публичного ответа. Проверка
// "не робот" обязательна, пределы частоты с адреса, свой месячный предел расходов посетителей (отдельно от общего),
// сохранённые ответы с проверкой версий копий. Поиск по частям подставлен посевом: части читаются от имени посетителя.

const SYSTEM: SystemActor = { type: 'system', job: 'kb.answer' };
let staff: ReaderStaff;
let stub: StubAiClient;
let jobs: MemoryJobQueue;
let rateKey: string;

beforeEach(async () => {
  jobs = new MemoryJobQueue();
  setJobQueueForTests(jobs);
  stub = new StubAiClient();
  setAiClientForTests(stub);
  staff = await readerStaff();
  rateKey = `kb-answer:test:${randomUUID()}`;
  await pools.root.query(`delete from hda_runs`);
  await pools.root.query(`delete from hda_org_cutoffs`);
  await pools.root.query(`delete from hdk_answer_cache`);
  await pools.root.query(`delete from hdc_settings where code like 'ai.%' or code like 'kb.%'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.answer_enabled', 'true'::jsonb), ('kb.allowed_domains', '["smartup.uz"]'::jsonb)`);
});
afterEach(() => {
  setAiClientForTests();
  setJobQueueForTests(null);
  setBotCheckForTests(null);
});

/** Блоки верхнего уровня копии для читателей. */
const blocksOf = async (articleId: string) => (await pools.root.query(`select doc from hdk_published where article_id = $1 and locale = 'ru'`, [articleId])).rows[0]?.doc.blocks as { attrs: { id: string } }[];
/** Поиск по частям посевом: статьи одной частью 0 со всеми блоками; текст читается от имени спрашивающего. */
const found = (...articles: Draft[]): AnswerDeps => ({
  findParts: async (reader) => {
    const refs = [];
    for (const a of articles) refs.push({ articleId: a.articleId, locale: 'ru' as const, part: 0, blockIds: ((await blocksOf(a.articleId)) ?? []).map((b) => b.attrs.id) });
    return { parts: await offeredParts(reader, refs) };
  },
});
const ask = (question: string, deps: AnswerDeps, key = rateKey, botToken: string | null = null) => publicAskQuestion({ question, locale: 'ru' }, { rateKey: key, botToken }, deps);

async function runJobs(): Promise<void> {
  const queued = jobs.sent.filter((job) => job.name === 'kb.answer');
  jobs.sent.length = 0;
  for (const job of queued) await runAnswerJob(SYSTEM, job.data);
}

const answers = async () => (await pools.root.query(`select count(*)::int as n from hdk_answers`)).rows[0].n as number;

test('failed or unreachable bot check: no answer and no model call, search works', async () => {
  const shift = await article(staff, { title: 'Закрытие смены zxqshift', doc: docWith({ text: 'Смена закрывается в разделе Касса zxqshift' }) });
  await runIndexJob({ type: 'system', job: 'kb.index' }, { articleId: shift.articleId });
  const before = await answers();
  for (const verdict of ['failed', 'unavailable'] as const) {
    setBotCheckForTests({ enabled: true, verify: async () => verdict });
    expect(await ask('Как закрыть смену zxqshift?', found(shift))).toEqual({ status: 'bot_check', articles: [] });
  }
  expect(await answers()).toBe(before);
  expect(stub.calls).toHaveLength(0);
  // Поиск посетителя при этом работает.
  expect((await publicSearchKb({ text: 'zxqshift', locale: 'ru' })).articles.map((a) => a.number)).toContain(shift.number);
  setBotCheckForTests({ enabled: true, verify: async (token) => (token === 'ok-token' ? 'passed' : 'failed') });
  expect((await ask('Как закрыть смену zxqshift?', found(shift), rateKey, 'ok-token')).status).toBe('pending');
});

test('sixth question in ten minutes from one address is limited', async () => {
  const shift = await article(staff, { title: 'Закрытие смены', doc: docWith({ text: 'Смена закрывается в разделе Касса' }) });
  for (let i = 1; i <= 5; i++) expect((await ask(`Как закрыть смену номер ${'и'.repeat(i)}?`, found(shift))).status, String(i)).toBe('pending');
  expect(await ask('Как закрыть смену сегодня?', found(shift))).toEqual({ status: 'limited', articles: [] });
  // Другой адрес считается отдельно.
  expect((await ask('Как закрыть смену сегодня?', found(shift), `${rateKey}:other`)).status).toBe('pending');
});

test('the address limit comes before the bot check: the sixth question does not reach the check service', async () => {
  // Проход исправлений K3 и K4, находка B-M3: каждый вызов проверки "не робот" это запрос к Cloudflare.
  const shift = await article(staff, { title: 'Закрытие смены', doc: docWith({ text: 'Смена закрывается в разделе Касса' }) });
  let verified = 0;
  setBotCheckForTests({
    enabled: true,
    verify: async () => {
      verified += 1;
      return 'failed';
    },
  });
  for (let i = 1; i <= 5; i++) expect((await ask(`Как закрыть смену ${i}?`, found(shift), rateKey, 'junk')).status, String(i)).toBe('bot_check');
  expect(verified).toBe(5);
  expect(await ask('Как закрыть смену 6?', found(shift), rateKey, 'junk')).toEqual({ status: 'limited', articles: [] });
  expect(verified).toBe(5);
});

test('visitor budget reached: limited, one audit record and one notice, the assistant is not touched', async () => {
  const shift = await article(staff, { title: 'Закрытие смены', doc: docWith({ text: 'Смена закрывается в разделе Касса' }) });
  const clientArticle = await article(staff, { title: 'Закрытие смены для клиентов', audience: 'clients', doc: docWith({ text: 'Смена клиента закрывается в разделе Касса' }) });
  await pools.root.query(`insert into hda_runs (purpose, model, outcome, visitor_cost_usd) values ('kb_answer_public', 'claude-haiku-5-5', 'ok', 100)`);
  expect(await ask('Как закрыть смену?', found(shift))).toEqual({ status: 'limited', articles: [] });
  const audit = () => pools.root.query(`select count(*)::int as n from hdc_audit_log where object_id = 'ai.cutoff' and diff->>'cut' = 'kb_public'`).then((r) => r.rows[0].n as number);
  const notices = () => pools.root.query(`select count(*)::int as n from hdn_notifications where kind = 'ai_budget' and payload->>'percent' = 'kb_public'`).then((r) => r.rows[0].n as number);
  const first = await runAiBudget({ type: 'system', job: 'ai.budget' });
  expect(first).toMatchObject({ publicCut: true, allCut: false, orgsCut: 0, spentUsd: 0 });
  expect(await audit()).toBe(1);
  const sent = await notices();
  expect(sent).toBeGreaterThan(0);
  // Повтор задачи ничего не дублирует.
  expect((await runAiBudget({ type: 'system', job: 'ai.budget' })).publicCut).toBe(false);
  expect([await audit(), await notices()]).toEqual([1, sent]);
  // Помощник и ответ клиенту работают: отключение kb_public их не касается, общий расход не вырос.
  const client = (await seedTwoOrgs()).aUser.actor;
  const asked = await askQuestion(client, { question: 'Как закрыть смену клиента?', locale: 'ru' }, found(clientArticle));
  expect(asked.status).toBe('pending');
  await runJobs();
  if (asked.status === 'pending') expect((await readAnswer(client, { answerId: asked.answerId, pollToken: asked.pollToken })).status).toBe('answered');
});

test('repeated question is served from the saved answer, a new version or a forged entry is not', async () => {
  const shift = await article(staff, { title: 'Закрытие смены', doc: docWith({ text: 'Смена закрывается в разделе Касса' }) });
  const first = await ask('Как закрыть смену?', found(shift));
  expect(first.status).toBe('pending');
  await runJobs();
  expect(stub.calls).toHaveLength(1);
  if (first.status !== 'pending') return;
  const view = await publicReadAnswer({ answerId: first.answerId, pollToken: first.pollToken });
  expect(view.status).toBe('answered');
  // Тот же вопрос иначе записанный: из сохранённого, без вызова модели и без задачи.
  const again = await ask('  как ЗАКРЫТЬ смену  ', found(shift));
  expect(jobs.sent.filter((job) => job.name === 'kb.answer')).toHaveLength(0);
  expect(stub.calls).toHaveLength(1);
  if (again.status !== 'pending') throw new Error(again.status);
  expect(await publicReadAnswer({ answerId: again.answerId, pollToken: again.pollToken })).toEqual(view);
  expect((await pools.root.query(`select from_cache from hdk_answers where answer_id = $1`, [again.answerId])).rows[0].from_cache).toBe(true);
  // Новая версия статьи: сохранённый ответ ссылается на прежнюю версию, не отдаётся; готовый ответ тоже.
  await republish(staff, shift, 'Закрытие смены', docWith({ text: 'Смена теперь закрывается в разделе Продажи' }));
  expect((await publicReadAnswer({ answerId: first.answerId, pollToken: first.pollToken })).status).toBe('no_answer');
  const third = await ask('Как закрыть смену?', found(shift));
  expect(jobs.sent.filter((job) => job.name === 'kb.answer')).toHaveLength(1);
  await runJobs();
  expect(stub.calls).toHaveLength(2);
  if (third.status === 'pending') expect((await publicReadAnswer({ answerId: third.answerId, pollToken: third.pollToken })).status).toBe('answered');
});

test('visitor never gets a client article block, even from a forged saved answer', async () => {
  const shift = await article(staff, { title: 'Закрытие смены', doc: docWith({ text: 'Смена закрывается в разделе Касса' }) });
  const secret = await article(staff, { title: 'Клиентская касса', audience: 'clients', doc: docWith({ text: 'Клиентский текст zxqclientonly' }) });
  const first = await ask('Как закрыть смену?', found(shift));
  await runJobs();
  if (first.status !== 'pending') throw new Error(first.status);
  // Подмена сохранённого ответа в базе: выбор указывает на блок клиентской статьи её действующей версии.
  const copy = (await pools.root.query(`select version_id, doc from hdk_published where article_id = $1`, [secret.articleId])).rows[0];
  const forged = [{ articleId: secret.articleId, locale: 'ru', versionId: copy.version_id, blockIds: [copy.doc.blocks[0].attrs.id] }];
  await pools.root.query(`update hdk_answer_cache set block_refs = $1::jsonb, article_ids = array[$2::uuid]`, [JSON.stringify(forged), secret.articleId]);
  const again = await ask('Как закрыть смену?', found(shift));
  if (again.status !== 'pending') throw new Error(again.status);
  // Подменённая запись не прошла чтение от имени посетителя: удалена, ответ готовится заново.
  expect((await pools.root.query(`select count(*)::int as n from hdk_answer_cache where $1 = any(article_ids)`, [secret.articleId])).rows[0].n).toBe(0);
  await runJobs();
  const view = await publicReadAnswer({ answerId: again.answerId, pollToken: again.pollToken });
  expect(JSON.stringify(view)).not.toContain('zxqclientonly');
  // Подмена готового ответа тоже не открывает текст: блоки читаются от имени посетителя.
  await pools.root.query(`alter table hdk_answers disable trigger t_hdk_answers_guard`);
  try {
    await pools.root.query(`update hdk_answers set block_refs = $1::jsonb, article_ids = array[$2::uuid] where answer_id = $3`, [JSON.stringify(forged), secret.articleId, first.answerId]);
  } finally {
    await pools.root.query(`alter table hdk_answers enable trigger t_hdk_answers_guard`);
  }
  const forgedView = await publicReadAnswer({ answerId: first.answerId, pollToken: first.pollToken });
  expect(forgedView.status).toBe('no_answer');
  expect(JSON.stringify(forgedView)).not.toContain('zxqclientonly');
  // Модель называет блок клиентской статьи: его нет в показанном, ответа нет.
  stub.respond = () => ({ action: 'answer', picks: forged.map((p) => ({ articleId: p.articleId, blockIds: p.blockIds })), leadId: 'direct_answer' });
  const third = await ask('Как закрыть клиентскую смену?', found(shift, secret));
  await runJobs();
  if (third.status !== 'pending') throw new Error(third.status);
  const thirdView = await publicReadAnswer({ answerId: third.answerId, pollToken: third.pollToken });
  expect(thirdView.status).toBe('no_answer');
  expect(JSON.stringify(thirdView)).not.toContain('zxqclientonly');
  expect(stub.calls.at(-1)!.data).not.toContain('zxqclientonly');
});

// HDK1 М5 (решение 0513): два одинаковых вопроса до первого ответа дают один вызов модели (вторая задача берёт
// сохранённый ответ); строка, которую страница уже показала как "ответа нет" (старше ANSWER_PENDING_SEC), модель не вызывает.
test('HDK1 М5: одинаковые вопросы подряд дают один вызов модели, устаревшая строка модель не вызывает', async () => {
  const shift = await article(staff, { title: 'Закрытие смены', doc: docWith({ text: 'Смена закрывается в разделе Касса' }) });
  const first = await ask('Как закрыть смену сегодня?', found(shift));
  const second = await ask('как закрыть смену сегодня', found(shift));
  expect(jobs.sent.filter((job) => job.name === 'kb.answer')).toHaveLength(2);
  await runJobs();
  expect(stub.calls).toHaveLength(1);
  if (first.status !== 'pending' || second.status !== 'pending') throw new Error('нет ответа');
  expect((await publicReadAnswer({ answerId: second.answerId, pollToken: second.pollToken })).status).toBe('answered');
  expect((await pools.root.query(`select ai_run_id from hdk_answers where answer_id = $1`, [second.answerId])).rows[0].ai_run_id).toBeNull();

  await pools.root.query(`delete from hdk_answer_cache`);
  const late = await ask('Где закрыть смену кассы?', found(shift));
  if (late.status !== 'pending') throw new Error(late.status);
  // Время создания держит триггер служебных колонок: правка мимо триггеров.
  const client = await pools.root.connect();
  try {
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    await client.query(`update hdk_answers set created_on = now() - interval '10 minutes' where answer_id = $1`, [late.answerId]);
    await client.query('commit');
  } finally {
    client.release();
  }
  await runJobs();
  expect(stub.calls).toHaveLength(1);
  expect((await pools.root.query(`select status from hdk_answers where answer_id = $1`, [late.answerId])).rows[0].status).toBe('no_answer');
});

test('HDK1 М6: попадание в сохранённый ответ не вызывает поиск, после смены версии "ответа нет" со статьями ответа', async () => {
  const shift = await article(staff, { title: 'Закрытие смены', doc: docWith({ text: 'Смена закрывается в разделе Касса' }) });
  const first = await ask('Как закрыть смену?', found(shift));
  await runJobs();
  expect(first.status).toBe('pending');
  let searches = 0;
  const counted: AnswerDeps = { findParts: async (reader, input) => { searches += 1; return found(shift).findParts(reader, input); } };
  const again = await ask('Как закрыть смену?', counted);
  expect(searches).toBe(0);
  expect(stub.calls).toHaveLength(1);
  if (again.status !== 'pending') throw new Error(again.status);
  expect((await publicReadAnswer({ answerId: again.answerId, pollToken: again.pollToken })).status).toBe('answered');
  // Строка ответа из кеша помнит статьи ответа: после новой версии читатель видит их в "ответа нет".
  await republish(staff, shift, 'Закрытие смены', docWith({ text: 'Смена теперь закрывается в разделе Продажи' }));
  const view = await publicReadAnswer({ answerId: again.answerId, pollToken: again.pollToken });
  expect(view).toMatchObject({ status: 'no_answer', articles: [expect.objectContaining({ articleId: shift.articleId })] });
  // Устаревший сохранённый ответ удалён, следующий вопрос снова ищет.
  await ask('Как закрыть смену?', counted);
  expect(searches).toBe(1);
});
