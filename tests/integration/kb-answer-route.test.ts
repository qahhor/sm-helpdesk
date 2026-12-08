import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { type AnswerDeps, offeredParts } from '@/modules/hdk/api/answer';
import { handleKbAnswerRequest, type KbAnswerDeps } from '@/modules/hdk/api/answer-http';
import { runAnswerJob } from '@/modules/hdk/api/answer-jobs';
import type { ClientContext } from '@/modules/hdu/api/orgs';
import { signEmbedToken } from '@/modules/hdu/core/embed-token';
import { pools } from './helpers/db';
import type { Draft } from './helpers/kb-flow';
import { article, docWith, readerStaff } from './helpers/kb-reader';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Веха K4, задача 7 (ТЗ 18.11, KB-14; решение 0236): POST и GET /api/kb/answer. Схема, сессия кабинета, чужой токен
// опроса, зона site без чтения сессии, ответ без кеша. Поиск по частям подставлен посевом.

const SYSTEM: SystemActor = { type: 'system', job: 'kb.answer' };
const HUB = process.env.HUB_URL ?? 'http://localhost:3000';
const URL_BASE = `${HUB}/api/kb/answer`;
let f: Fixture;
let jobs: MemoryJobQueue;
let shift: Draft;
let clients: Draft;

beforeEach(async () => {
  f = await seedTwoOrgs();
  jobs = new MemoryJobQueue();
  setJobQueueForTests(jobs);
  setAiClientForTests(new StubAiClient());
  await pools.root.query(`delete from hdc_rate_limits`);
  await pools.root.query(`delete from hdc_settings where code like 'kb.%'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.answer_enabled', 'true'::jsonb), ('kb.allowed_domains', '["smartup.uz"]'::jsonb)`);
  const staff = await readerStaff();
  shift = await article(staff, { title: 'Закрытие смены', doc: docWith({ text: 'Смена закрывается в разделе Касса' }) });
  clients = await article(staff, { title: 'Клиентская касса', audience: 'clients', doc: docWith({ text: 'Клиентский текст кассы' }) });
});
afterEach(() => {
  setAiClientForTests();
  setJobQueueForTests(null);
});

const blockIds = async (a: Draft) => ((await pools.root.query(`select doc from hdk_published where article_id = $1`, [a.articleId])).rows[0].doc.blocks as { attrs: { id: string } }[]).map((b) => b.attrs.id);
const finder: AnswerDeps = {
  findParts: async (reader) => ({ parts: await offeredParts(reader, await Promise.all([shift, clients].map(async (a) => ({ articleId: a.articleId, locale: 'ru' as const, part: 0, blockIds: await blockIds(a) })))) }),
};
const deps = (client: ClientContext | null, onSession?: () => void): KbAnswerDeps => ({
  ...finder,
  currentClient: async () => {
    onSession?.();
    return client;
  },
});
const asClient = () => ({ actor: f.aUser.actor }) as unknown as ClientContext;
// Запрос со страницы портала: браузер ставит Origin портала (веха CA, решение 0311).
const post = (zone: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`${URL_BASE}?zone=${zone}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: HUB, ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
const get = (params: Record<string, string>) => new Request(`${URL_BASE}?${new URLSearchParams(params)}`);

async function runJobs(): Promise<void> {
  const queued = jobs.sent.filter((job) => job.name === 'kb.answer');
  jobs.sent.length = 0;
  for (const job of queued) await runAnswerJob(SYSTEM, job.data);
}

test('site zone never reads the session and answers from public articles only', async () => {
  let read = false;
  const site = deps(asClient(), () => {
    read = true;
  });
  const asked = await handleKbAnswerRequest(post('site', { question: 'Как закрыть смену в кассе?', locale: 'ru' }, { cookie: 'hub_session=client' }), site);
  expect(asked.status).toBe(200);
  expect(asked.headers.get('cache-control')).toBe('private, no-store');
  const body = (await asked.json()) as { status: string; answerId: string; pollToken: string };
  expect(body.status).toBe('pending');
  await runJobs();
  const view = await handleKbAnswerRequest(get({ zone: 'site', answerId: body.answerId, pollToken: body.pollToken }), site);
  expect(view.status).toBe(200);
  const text = await view.text();
  expect(text).toContain('"status":"answered"');
  expect(text).not.toContain('Клиентский текст');
  // Идентификатора статьи и аудитории в ответе браузеру нет: номер и адрес.
  expect(text).not.toContain(shift.articleId);
  expect(read).toBe(false);
});

test('portal zone needs the client session, a token of another answer or zone is not found', async () => {
  expect((await handleKbAnswerRequest(post('portal', { question: 'Как закрыть смену в кассе?', locale: 'ru' }), deps(null))).status).toBe(401);
  const asked = await handleKbAnswerRequest(post('portal', { question: 'Как закрыть смену в кассе?', locale: 'ru' }), deps(asClient()));
  const body = (await asked.json()) as { status: string; answerId: string; pollToken: string };
  expect(body.status).toBe('pending');
  await runJobs();
  const ok = await handleKbAnswerRequest(get({ zone: 'portal', answerId: body.answerId, pollToken: body.pollToken }), deps(asClient()));
  expect(ok.status).toBe(200);
  // Чужой токен, чужой ответ, ответ клиента в зоне посетителя: 404.
  for (const params of [
    { zone: 'portal', answerId: body.answerId, pollToken: 'A'.repeat(43) },
    { zone: 'portal', answerId: randomUUID(), pollToken: body.pollToken },
    { zone: 'site', answerId: body.answerId, pollToken: body.pollToken },
  ])
    expect((await handleKbAnswerRequest(get(params), deps(asClient()))).status, JSON.stringify(params)).toBe(404);
  // Токен виджета в кабинете не принимается.
  expect((await handleKbAnswerRequest(post('portal', { question: 'Как закрыть смену?', locale: 'ru' }, { authorization: 'Bearer x' }), deps(asClient()))).status).toBe(403);
});

test('schema, method, media type and body size', async () => {
  const d = deps(asClient());
  for (const body of [{ question: 'Как?', locale: 'xx' }, { question: 'Как закрыть смену?', locale: 'ru', userId: f.aUser.userId }, { question: 'x'.repeat(2001), locale: 'ru' }, { locale: 'ru' }])
    expect((await handleKbAnswerRequest(post('portal', body), d)).status, JSON.stringify(body).slice(0, 60)).toBe(400);
  expect((await handleKbAnswerRequest(post('portal', '{oops'), d)).status).toBe(400);
  expect((await handleKbAnswerRequest(post('nowhere', { question: 'Как закрыть смену?', locale: 'ru' }), d)).status).toBe(400);
  expect((await handleKbAnswerRequest(post('site', { question: 'Как закрыть смену?', locale: 'ru' }, { 'content-type': 'text/plain' }), d)).status).toBe(415);
  expect((await handleKbAnswerRequest(post('site', { question: 'Как закрыть смену?', locale: 'ru', botToken: 'x'.repeat(5000) }), d)).status).toBe(413);
  expect((await handleKbAnswerRequest(new Request(`${URL_BASE}?zone=site`, { method: 'DELETE' }), d)).status).toBe(405);
  expect((await handleKbAnswerRequest(get({ zone: 'site' }), d)).status).toBe(400);
  expect((await handleKbAnswerRequest(get({ zone: 'site', answerId: 'nope', pollToken: 'nope' }), d)).status).toBe(400);
});

test('cabinet: a question of a client whose organization has AI processing off never reaches the model', async () => {
  // Проход исправлений K3 и K4, находка B-I3 (решение 0239): отказ организации от AI-обработки действует там, где клиент
  // известен (кабинет, виджет, обращения). Открытая справка анонимна и подчиняется правилам посетителя.
  const stub = new StubAiClient();
  setAiClientForTests(stub);
  await pools.root.query(`update hdu_organizations set is_ai_enabled = false where org_id = $1`, [f.orgA.orgId]);
  const asked = await handleKbAnswerRequest(post('portal', { question: 'Как закрыть смену в кассе?', locale: 'ru' }), deps(asClient()));
  expect(asked.status).toBe(200);
  const body = (await asked.json()) as { status: string; articles: { number: number }[] };
  expect(body.status).toBe('no_answer');
  expect(body.articles.map((a) => a.number)).toContain(clients.number);
  expect(jobs.sent.filter((job) => job.name === 'kb.answer')).toHaveLength(0);
  await runJobs();
  expect(stub.calls).toHaveLength(0);
  expect((await pools.root.query(`select count(*)::int as n from hda_runs where purpose in ('kb_answer', 'kb_answer_public')`)).rows[0].n).toBe(0);
  expect((await pools.root.query(`select count(*)::int as n from hdk_answers`)).rows[0].n).toBe(0);
});

test('widget: a question of a client whose organization has AI processing off never reaches the model', async () => {
  // Сверка уточнений ТЗ 1.3 (05.12.2026): отказ организации от AI в ответах справки был проверен только для кабинета.
  // Виджет идёт своим путём (токен виджета, withEmbedRequest), поэтому проверяется отдельно, с контролем: пока AI включён,
  // тот же токен ставит ответ в очередь, значит, отказ дальше даёт именно выключенный AI, а не токен.
  await pools.root.query(`update hdu_servers set context_key_mode = 'jwks', context_jwks_url = 'https://keys.smartup.example/jwks' where server_id = $1`, [f.server.serverId]);
  const token = await signEmbedToken({ userId: f.aUser.userId, orgId: f.orgA.orgId, serverId: f.server.serverId, platform: 'web' }, { secret: process.env.EMBED_TOKEN_SECRET as string, issuer: process.env.HUB_URL as string });
  const widget = { authorization: `Bearer ${token}` };
  const control = await handleKbAnswerRequest(post('widget', { question: 'Как закрыть смену в кассе?', locale: 'ru' }, widget), deps(null));
  expect(control.status).toBe(200);
  expect(((await control.json()) as { status: string }).status).toBe('pending');
  jobs.sent.length = 0;
  const answersBefore = (await pools.root.query(`select count(*)::int as n from hdk_answers`)).rows[0].n as number;

  const stub = new StubAiClient();
  setAiClientForTests(stub);
  await pools.root.query(`update hdu_organizations set is_ai_enabled = false where org_id = $1`, [f.orgA.orgId]);
  await pools.root.query(`delete from hdc_rate_limits`);
  const asked = await handleKbAnswerRequest(post('widget', { question: 'Как закрыть смену в кассе сегодня?', locale: 'ru' }, widget), deps(null));
  expect(asked.status).toBe(200);
  const body = (await asked.json()) as { status: string; articles: { number: number }[] };
  expect(body.status).toBe('no_answer');
  expect(body.articles.map((a) => a.number)).toContain(clients.number);
  expect(jobs.sent.filter((job) => job.name === 'kb.answer')).toHaveLength(0);
  await runJobs();
  expect(stub.calls).toHaveLength(0);
  expect((await pools.root.query(`select count(*)::int as n from hda_runs where purpose in ('kb_answer', 'kb_answer_public')`)).rows[0].n).toBe(0);
  expect((await pools.root.query(`select count(*)::int as n from hdk_answers`)).rows[0].n).toBe(answersBefore);
});

test('a question with an unknown search log entry is answered as usual, without the link', async () => {
  // Проход исправлений K3 и K4, находка B-M2: строка журнала поиска могла быть удалена очисткой или не существовать.
  for (const zone of ['site', 'portal'] as const) {
    await pools.root.query(`delete from hdc_rate_limits`);
    const asked = await handleKbAnswerRequest(post(zone, { question: `Как закрыть смену в кассе ${zone}?`, locale: 'ru', logId: randomUUID() }), deps(asClient()));
    expect(asked.status, zone).toBe(200);
    expect(((await asked.json()) as { status: string }).status, zone).toBe('pending');
  }
  expect((await pools.root.query(`select count(*)::int as n from hdk_answers where search_log_id is null`)).rows[0].n).toBe(2);
});

test('CA-S1: cabinet zone needs the portal Origin, a foreign or missing Origin is 403 and the model is not called', async () => {
  // Веха CA, поток А (ТЗ 14.3, решение 0311): POST по сессии кабинета проверяет Origin, как остальные обработчики с
  // сессией (isSameOriginJson). Сессия не читается, вопрос не записывается, бюджет AI не тратится.
  const stub = new StubAiClient();
  setAiClientForTests(stub);
  const question = { question: 'Как закрыть смену в кассе?', locale: 'ru' };
  const noOrigin = new Request(`${URL_BASE}?zone=portal`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(question) });
  for (const [name, request] of [
    ['foreign origin', post('portal', question, { origin: 'https://evil.example' })],
    ['no origin', noOrigin],
    ['cross-site fetch', post('portal', question, { 'sec-fetch-site': 'cross-site' })],
  ] as const) {
    let read = false;
    const response = await handleKbAnswerRequest(
      request,
      deps(asClient(), () => {
        read = true;
      }),
    );
    expect(response.status, name).toBe(403);
    expect(read, name).toBe(false);
  }
  expect(jobs.sent.filter((job) => job.name === 'kb.answer')).toHaveLength(0);
  expect((await pools.root.query(`select count(*)::int as n from hdk_answers`)).rows[0].n).toBe(0);
  // Своя страница проходит.
  const own = await handleKbAnswerRequest(post('portal', question), deps(asClient()));
  expect(own.status).toBe(200);
  expect(((await own.json()) as { status: string }).status).toBe('pending');
  await runJobs();
  expect(stub.calls.length).toBeGreaterThan(0);
  // Сайт без Origin не меняется: своя защита (предел по адресу и проверка "не робот").
  await pools.root.query(`delete from hdc_rate_limits`);
  const site = await handleKbAnswerRequest(new Request(`${URL_BASE}?zone=site`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question: 'Где закрыть смену кассы?', locale: 'ru' }) }), deps(null));
  expect(site.status).toBe(200);
});
