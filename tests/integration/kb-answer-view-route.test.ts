import { afterEach, beforeEach, expect, test } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { offeredParts } from '@/modules/hdk/api/answer';
import { handleKbAnswerRequest, type KbAnswerDeps } from '@/modules/hdk/api/answer-http';
import { runAnswerJob } from '@/modules/hdk/api/answer-jobs';
import { pools } from './helpers/db';
import type { Draft } from './helpers/kb-flow';
import { article, docWith, readerStaff } from './helpers/kb-reader';
import { seedTwoOrgs } from './isolation/fixture';

// Веха K4, поток Д (задача координатора сверх плана, решение 0238): что страница поиска получает от GET /api/kb/answer.
// Готовый ответ это идентификатор вступления, блоки опубликованных статей и источники, больше ничего: текст модели до
// читателя не доходит ни в каком поле. Блоки фрагмента для AI в ответ входят (решение 0236, п. 11), но фрагмент
// источником не показывается: у его блоков номер статьи null, его заголовка и номера в ответе нет.

const SYSTEM: SystemActor = { type: 'system', job: 'kb.answer' };
let jobs: MemoryJobQueue;
let stub: StubAiClient;
let shift: Draft;
let fragment: Draft;

beforeEach(async () => {
  await seedTwoOrgs();
  jobs = new MemoryJobQueue();
  setJobQueueForTests(jobs);
  stub = new StubAiClient();
  setAiClientForTests(stub);
  await pools.root.query(`delete from hdc_rate_limits`);
  await pools.root.query(`delete from hdc_settings where code like 'kb.%'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.answer_enabled', 'true'::jsonb), ('kb.allowed_domains', '["smartup.uz"]'::jsonb)`);
  const staff = await readerStaff();
  shift = await article(staff, { title: 'Закрытие смены', doc: docWith({ text: 'Смена закрывается в разделе Касса' }) });
  fragment = await article(staff, { title: 'Фрагмент про кассу ЗАГОЛОВОК-ФРАГМЕНТА', type: 'ai_fragment', doc: docWith({ text: 'Утверждённый текст фрагмента о кассе' }) });
});
afterEach(() => {
  setAiClientForTests();
  setJobQueueForTests(null);
});

const firstBlock = async (a: Draft) => ((await pools.root.query(`select doc from hdk_published where article_id = $1`, [a.articleId])).rows[0].doc.blocks as { attrs: { id: string } }[])[0]!.attrs.id;
const deps = (): KbAnswerDeps => ({
  findParts: async (reader) => ({
    parts: await offeredParts(
      reader,
      await Promise.all([fragment, shift].map(async (a) => ({ articleId: a.articleId, locale: 'ru' as const, part: 0, blockIds: [await firstBlock(a)] }))),
    ),
  }),
  currentClient: async () => null,
});

test('the answer view has only a lead id, published blocks and sources; an ai fragment is not a source', async () => {
  const [fragmentBlock, shiftBlock] = [await firstBlock(fragment), await firstBlock(shift)];
  // Модель вернула и свой текст: схема ответа его не принимает или он отбрасывается, читатель его не видит.
  stub.respond = () => ({ action: 'answer', picks: [{ articleId: fragment.articleId, blockIds: [fragmentBlock] }, { articleId: shift.articleId, blockIds: [shiftBlock] }], leadId: 'steps' });
  const asked = await handleKbAnswerRequest(
    new Request('http://localhost/api/kb/answer?zone=site', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question: 'Как закрыть смену в кассе?', locale: 'ru' }) }),
    deps(),
  );
  const { answerId, pollToken } = (await asked.json()) as { answerId: string; pollToken: string };
  for (const job of jobs.sent.splice(0).filter((j) => j.name === 'kb.answer')) await runAnswerJob(SYSTEM, job.data);
  const response = await handleKbAnswerRequest(new Request(`http://localhost/api/kb/answer?${new URLSearchParams({ zone: 'site', answerId, pollToken })}`), deps());
  const text = await response.text();
  const view = JSON.parse(text) as { status: string; leadId: string; blocks: { article: number | null; block: { attrs: { id: string } } }[]; sources: { number: number; title: string }[] };
  expect(Object.keys(view).sort()).toEqual(['blocks', 'leadId', 'sources', 'status']);
  expect(view).toMatchObject({ status: 'answered', leadId: 'steps' });
  expect(view.blocks.map((b) => [b.article, b.block.attrs.id])).toEqual([
    [null, fragmentBlock],
    [shift.number, shiftBlock],
  ]);
  expect(view.sources.map((s) => s.number)).toEqual([shift.number]);
  expect(text).toContain('Утверждённый текст фрагмента о кассе');
  expect(text).not.toContain('ЗАГОЛОВОК-ФРАГМЕНТА');
  expect(text).not.toContain(`"number":${fragment.number}`);

  // Модель приложила свою фразу: ответа нет, читатель видит статьи.
  stub.respond = () => ({ action: 'answer', picks: [{ articleId: shift.articleId, blockIds: [shiftBlock] }], leadId: 'steps', lead: 'СВОЙ ТЕКСТ МОДЕЛИ' });
  const again = await handleKbAnswerRequest(
    new Request('http://localhost/api/kb/answer?zone=site', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.50' }, body: JSON.stringify({ question: 'Где закрыть смену кассы?', locale: 'ru' }) }),
    deps(),
  );
  const second = (await again.json()) as { answerId: string; pollToken: string };
  for (const job of jobs.sent.splice(0).filter((j) => j.name === 'kb.answer')) await runAnswerJob(SYSTEM, job.data);
  const read = await (await handleKbAnswerRequest(new Request(`http://localhost/api/kb/answer?${new URLSearchParams({ zone: 'site', answerId: second.answerId, pollToken: second.pollToken })}`), deps())).text();
  expect(read).not.toContain('СВОЙ ТЕКСТ МОДЕЛИ');
  expect(JSON.parse(read).status).toBe('no_answer');
});
