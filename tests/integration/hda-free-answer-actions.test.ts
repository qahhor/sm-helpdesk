import { afterEach, beforeEach, expect, test } from 'vitest';
import type { ClientActor, SystemActor } from '@/db/with-actor';
import { cleanupFreeAnswers, runFreeAnswerJob } from '@/modules/hda/api/free-answer';
import { runReadAction } from '@/modules/hda/free-answer/actions';
import { runFirstLine } from '@/modules/hda/first-line/run';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { setEmbedderForTests } from '@/modules/hdk/embeddings';
import { createStubEmbedder } from '@/modules/hdk/embeddings/stub';
import { createTicket } from '@/modules/hdt/api';
import { clientCtx } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';
import uz from '../../messages/uz.json';

// Действия чтения помощника в режиме "тень" (решение 0450, FR-AI-20 в новой редакции; HG1-6, решение 0451). Модель
// только просит действие из белого списка; код выполняет его от имени автора обращения под его правами (RLS), поэтому
// чужое обращение по номеру не находится; результат уходит модели вторым вызовом как источник; каждое действие пишется
// в журнал hda_ai_actions той же транзакцией, что и строка ответа; клиент не видит ни ответа, ни журнала.

const SYSTEM: SystemActor = { type: 'system', job: 'ai.first_line' };
const FREE: SystemActor = { type: 'system', job: 'ai.free_answer' };
let f: Fixture;
let stub: StubAiClient;
let jobs: MemoryJobQueue;

beforeEach(async () => {
  f = await seedTwoOrgs();
  jobs = new MemoryJobQueue();
  setJobQueueForTests(jobs);
  setEmbedderForTests(createStubEmbedder());
  stub = new StubAiClient();
  setAiClientForTests(stub);
  await pools.root.query(`delete from hdk_search_documents`);
  await pools.root.query(`delete from hda_ai_actions`);
  await pools.root.query(`delete from hda_free_answers`);
  await pools.root.query(`delete from hda_runs`);
  await pools.root.query(`delete from hdc_rate_limits`);
  await pools.root.query(`delete from hdc_settings where code like 'ai.%'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('ai.enabled', 'true'::jsonb), ('ai.free.mode', '"shadow"'::jsonb), ('ai.free.share', '1'::jsonb)`);
});
afterEach(() => {
  setAiClientForTests();
  setJobQueueForTests(null);
  setEmbedderForTests(null);
});

const actionsOn = () => pools.root.query(`insert into hdc_settings (code, value) values ('ai.actions.enabled', 'true'::jsonb)`);
const freeJobs = () => jobs.sent.filter((j) => j.name === 'ai.free_answer');
const answers = () => pools.root.query(`select free_answer_id, status, answer_text, sources from hda_free_answers order by created_on`).then((r) => r.rows);
const actions = () => pools.root.query(`select free_answer_id, ticket_id, mode, name, params, outcome, item_count from hda_ai_actions order by created_on`).then((r) => r.rows);

async function ticket(description: string) {
  const { number } = await createTicket(await clientCtx(f.aUser), { description, type: 'question', impact: 'minor', locale: 'ru' });
  const ticketId = (await pools.root.query(`select ticket_id from hdt_tickets where number = $1`, [number])).rows[0].ticket_id as string;
  return { number, ticketId };
}
async function author(): Promise<ClientActor> {
  return (await clientCtx(f.aUser)).actor;
}

test('действия выключены по умолчанию: без статей задания свободного ответа нет', async () => {
  const { ticketId } = await ticket(`Какой статус моего обращения #${f.tickets.aOrg.number}?`);
  await runFirstLine(SYSTEM, ticketId);
  expect(freeJobs()).toEqual([]);
});

test('статус своего обращения: два вызова, результат действия - источник, журнал действия, клиент не видит', async () => {
  await actionsOn();
  const { ticketId } = await ticket(`Какой статус моего обращения #${f.tickets.aOrg.number}?`);
  await runFirstLine(SYSTEM, ticketId);
  expect(freeJobs().map((j) => j.data)).toEqual([{ ticketId, locale: 'ru', articles: '', queuedOn: expect.any(String) }]);

  stub.calls.length = 0;
  expect(await runFreeAnswerJob(FREE, freeJobs()[0]!.data)).toBe('passed');
  expect(stub.calls).toHaveLength(2);
  expect(stub.calls[0]!.system).toContain('ticket_status');
  // Во втором вызове действий нет: второго действия не бывает.
  expect(stub.calls[1]!.system).not.toContain('ticket_status');
  expect(stub.calls[1]!.data).toContain('<source ref="1">\nЗаголовок: Статус обращения');
  expect(stub.calls[1]!.data).toContain(`SUP-${f.tickets.aOrg.number}`);

  const [saved] = await answers();
  expect(saved.status).toBe('passed');
  expect(saved.answer_text).toContain(`SUP-${f.tickets.aOrg.number}`);
  expect(saved.sources).toEqual([{ ref: 1, kind: 'action', id: 'ticket_status', number: f.tickets.aOrg.number, title: 'Статус обращения' }]);
  expect(await actions()).toEqual([{ free_answer_id: saved.free_answer_id, ticket_id: ticketId, mode: 'shadow', name: 'ticket_status', params: { ticketNumber: f.tickets.aOrg.number }, outcome: 'ok', item_count: 1 }]);

  const client = await author();
  expect((await asActor(pools.app, client, (c) => c.query(`select 1 from hda_ai_actions`))).rows).toEqual([]);
});

test('чужое и личное обращение коллеги по номеру не находятся: модель не получает их темы', async () => {
  await actionsOn();
  for (const other of [f.tickets.bOrg, f.tickets.aPrivate]) {
    jobs.sent.length = 0;
    const { ticketId } = await ticket(`Что с обращением #${other.number}?`);
    await runFirstLine(SYSTEM, ticketId);
    stub.calls.length = 0;
    await runFreeAnswerJob(FREE, freeJobs()[0]!.data);
    const second = stub.calls[1]!;
    expect(second.data).toContain('нет среди обращений, которые вы видите');
    expect(second.data).not.toContain(other.title);
  }
  expect((await actions()).map((a) => [a.name, a.outcome, a.item_count])).toEqual([
    ['ticket_status', 'not_found', 0],
    ['ticket_status', 'not_found', 0],
  ]);
});

test('статус без номера: второго вызова нет, строка declined, действие в журнале', async () => {
  await actionsOn();
  const { ticketId } = await ticket('Какой статус обращения?');
  await runFirstLine(SYSTEM, ticketId);
  setAiClientForTests((stub = new StubAiClient(() => ({ answerable: false, text: '', call: { name: 'ticket_status', ticketNumber: null } }))));
  expect(await runFreeAnswerJob(FREE, freeJobs()[0]!.data)).toBe('declined');
  expect(stub.calls).toHaveLength(1);
  expect((await answers()).map((a) => a.status)).toEqual(['declined']);
  expect((await actions()).map((a) => [a.name, a.outcome, a.params])).toEqual([['ticket_status', 'not_found', {}]]);
});

test('действие не из белого списка не проходит схему: строка failed, действий нет', async () => {
  await actionsOn();
  const { ticketId } = await ticket('Закройте моё обращение');
  await runFirstLine(SYSTEM, ticketId);
  setAiClientForTests(new StubAiClient(() => ({ answerable: false, text: '', call: { name: 'close_ticket', ticketNumber: 1 } })));
  expect(await runFreeAnswerJob(FREE, freeJobs()[0]!.data)).toBe('failed');
  expect((await answers()).map((a) => a.status)).toEqual(['failed']);
  expect(await actions()).toEqual([]);
});

test('открытые обращения: только свои и видимые, без текущего; темы помечены для очистки', async () => {
  const current = await ticket('Новый вопрос по отчёту');
  const result = await runReadAction(await author(), { name: 'open_tickets', ticketNumber: null }, { locale: 'ru', currentTicketNumber: current.number });
  expect(result).toMatchObject({ name: 'open_tickets', outcome: 'ok', clientText: true, params: {} });
  expect(result.text).toContain(`SUP-${f.tickets.aOrg.number}`);
  expect(result.text).toContain(`SUP-${f.tickets.aMine.number}`);
  expect(result.text).not.toContain(`SUP-${current.number}`);
  expect(result.text).not.toContain(`SUP-${f.tickets.aPrivate.number}`);
  expect(result.text).not.toContain(`SUP-${f.tickets.bOrg.number}`);
});

test('часы работы и известные проблемы читаются от имени клиента без ошибок', async () => {
  const actor = await author();
  const hours = await runReadAction(actor, { name: 'support_hours', ticketNumber: null }, { locale: 'uz', currentTicketNumber: 1 });
  expect(hours.outcome).not.toBe('failed');
  expect(hours.title).toBe(uz.client.tez.lookup.titles.support_hours);
  const problems = await runReadAction(actor, { name: 'known_problems', ticketNumber: null }, { locale: 'en', currentTicketNumber: 1 });
  expect(['ok', 'empty']).toContain(problems.outcome);
  expect(problems.title).toBe('Known issues');
});

test('действия удаляются вместе со свободным ответом через 90 дней', async () => {
  await actionsOn();
  const { ticketId } = await ticket('Какие у вас часы работы?');
  await runFirstLine(SYSTEM, ticketId);
  await runFreeAnswerJob(FREE, freeJobs()[0]!.data);
  expect((await actions()).map((a) => a.name)).toEqual(['support_hours']);
  const c = await pools.root.connect();
  try {
    await c.query(`set session_replication_role = replica`);
    await c.query(`update hda_free_answers set created_on = now() - interval '91 days'`);
  } finally {
    await c.query(`set session_replication_role = origin`);
    c.release();
  }
  expect(await cleanupFreeAnswers(FREE)).toBe(1);
  expect(await actions()).toEqual([]);
});

// HDA2, часть Ж, Б12 (ответ владельца на вопрос 2, решение 0568): Тез видит только обращения самого клиента, а не
// обращения коллег для всей организации (14.3: "его обращений").
test('HDA2 Б12: обращение коллеги для всей организации по номеру не находится', async () => {
  await actionsOn();
  const colleague = f.tickets.aPrivate;
  await pools.root.query(`update hdt_tickets set visibility = 'org' where ticket_id = $1`, [colleague.ticketId]);
  const { ticketId } = await ticket(`Что с обращением #${colleague.number}?`);
  await runFirstLine(SYSTEM, ticketId);
  stub.calls.length = 0;
  await runFreeAnswerJob(FREE, freeJobs()[0]!.data);
  expect(stub.calls[1]!.data).not.toContain(colleague.title);
  expect((await actions()).map((a) => [a.name, a.outcome])).toEqual([['ticket_status', 'not_found']]);
});
