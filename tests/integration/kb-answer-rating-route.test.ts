import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { type AnswerDeps, offeredParts } from '@/modules/hdk/api/answer';
import { handleKbAnswerRequest, type KbAnswerDeps } from '@/modules/hdk/api/answer-http';
import { runAnswerJob } from '@/modules/hdk/api/answer-jobs';
import { handlePublicFeedback } from '@/modules/hdk/api/feedback';
import { pools } from './helpers/db';
import type { Draft } from './helpers/kb-flow';
import { article, docWith, readerStaff } from './helpers/kb-reader';
import { seedTwoOrgs } from './isolation/fixture';

// Веха K4, поток Д, задача 13 (стык с K3; решения 0236, п. 15, и 0238): ветка оценки ответа AI в POST /api/kb/feedback.
// Оценку ставит страница поиска по токену опроса, без сессии; одна оценка на готовый ответ, она же уходит в журнал
// поиска. Ветка не трогает оценки статей и не раскрывает, был ли ответ: ответ всегда один и тот же.

const SYSTEM: SystemActor = { type: 'system', job: 'kb.answer' };
const ANSWER_URL = 'http://localhost/api/kb/answer';
let jobs: MemoryJobQueue;
let shift: Draft;

beforeEach(async () => {
  await seedTwoOrgs();
  jobs = new MemoryJobQueue();
  setJobQueueForTests(jobs);
  setAiClientForTests(new StubAiClient());
  await pools.root.query(`delete from hdc_rate_limits`);
  await pools.root.query(`delete from hdc_settings where code like 'kb.%'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.answer_enabled', 'true'::jsonb), ('kb.allowed_domains', '["smartup.uz"]'::jsonb)`);
  shift = await article(await readerStaff(), { title: 'Закрытие смены', doc: docWith({ text: 'Смена закрывается в разделе Касса' }) });
});
afterEach(() => {
  setAiClientForTests();
  setJobQueueForTests(null);
});

const blockIds = async (a: Draft) => ((await pools.root.query(`select doc from hdk_published where article_id = $1`, [a.articleId])).rows[0].doc.blocks as { attrs: { id: string } }[]).map((b) => b.attrs.id);
const deps: KbAnswerDeps = {
  findParts: (async (reader) => ({ parts: await offeredParts(reader, [{ articleId: shift.articleId, locale: 'ru', part: 0, blockIds: await blockIds(shift) }]) })) satisfies AnswerDeps['findParts'],
  currentClient: async () => null,
};

/** Вопрос посетителя с готовым ответом и строкой журнала поиска. */
async function answered(): Promise<{ answerId: string; pollToken: string; logId: string }> {
  const [{ log_id: logId }] = (
    await pools.root.query(`insert into hdk_search_log (query_clean, locale, actor_kind, zone, results_count) values ('закрыть смену в кассе', 'ru', 'public', 'site', 1) returning log_id`)
  ).rows;
  const asked = await handleKbAnswerRequest(
    new Request(`${ANSWER_URL}?zone=site`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question: 'Как закрыть смену в кассе?', locale: 'ru', logId }) }),
    deps,
  );
  const body = (await asked.json()) as { status: string; answerId: string; pollToken: string };
  expect(body.status).toBe('pending');
  for (const job of jobs.sent.splice(0).filter((j) => j.name === 'kb.answer')) await runAnswerJob(SYSTEM, job.data);
  return { answerId: body.answerId, pollToken: body.pollToken, logId };
}

const rate = (body: unknown, extra: Record<string, string> = {}) =>
  handlePublicFeedback(
    new Request('http://localhost/api/kb/feedback', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.21', ...extra }, body: JSON.stringify(body) }),
  );
const ratingOf = async (answerId: string) => (await pools.root.query(`select rating from hdk_answers where answer_id = $1`, [answerId])).rows[0]?.rating;

test('rating of an answer by its poll token: once, also in the search log, no session and no article rating', async () => {
  const a = await answered();
  const first = await rate({ kind: 'answer', answerId: a.answerId, pollToken: a.pollToken, helpful: true }, { cookie: 'hub.session_token=abc' });
  expect(first.status).toBe(200);
  expect(await first.json()).toEqual({ ok: true });
  expect(first.headers.get('cache-control')).toBe('private, no-store');
  expect(first.headers.get('set-cookie')).toBeNull();
  expect(await ratingOf(a.answerId)).toBe(true);
  expect((await pools.root.query(`select ai_answered, ai_rating from hdk_search_log where log_id = $1`, [a.logId])).rows[0]).toEqual({ ai_answered: true, ai_rating: true });
  // Повтор и смена мнения не меняют оценку; ответ тот же.
  const again = await rate({ kind: 'answer', answerId: a.answerId, pollToken: a.pollToken, helpful: false });
  expect(again.status).toBe(200);
  expect(await again.json()).toEqual({ ok: true });
  expect(await ratingOf(a.answerId)).toBe(true);
  // Оценка ответа не становится оценкой статьи.
  expect((await pools.root.query(`select count(*)::int as n from hdk_feedback`)).rows[0].n).toBe(0);
});

test('a wrong token or an unknown answer changes nothing and answers the same way', async () => {
  const a = await answered();
  for (const body of [
    { kind: 'answer', answerId: a.answerId, pollToken: 'A'.repeat(43), helpful: false },
    { kind: 'answer', answerId: randomUUID(), pollToken: a.pollToken, helpful: false },
  ]) {
    const response = await rate(body);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  }
  expect(await ratingOf(a.answerId)).toBeNull();
});

test('the answer branch has its own strict schema and the shared rate limit', async () => {
  const a = await answered();
  for (const body of [
    { kind: 'answer', answerId: a.answerId, pollToken: a.pollToken },
    { kind: 'answer', answerId: 'nope', pollToken: a.pollToken, helpful: true },
    { kind: 'answer', answerId: a.answerId, pollToken: a.pollToken, helpful: 'yes' },
    { kind: 'answer', answerId: a.answerId, pollToken: a.pollToken, helpful: true, number: 1 },
    { kind: 'answer', answerId: a.answerId, pollToken: a.pollToken, helpful: true, userId: randomUUID() },
    { kind: 'idea', answerId: a.answerId, pollToken: a.pollToken, helpful: true },
  ])
    expect((await rate(body)).status, JSON.stringify(body)).toBe(400);
  expect(await ratingOf(a.answerId)).toBeNull();
  // Предел частоты оценок с адреса общий со статьями: 20 в час.
  let limited = 0;
  for (let i = 0; i < 25; i += 1) if ((await rate({ kind: 'answer', answerId: a.answerId, pollToken: a.pollToken, helpful: true }, { 'x-forwarded-for': '198.51.100.44' })).status === 429) limited += 1;
  expect(limited).toBe(5);
});
