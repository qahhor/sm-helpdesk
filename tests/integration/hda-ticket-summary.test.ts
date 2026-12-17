import { afterEach, beforeEach, expect, test } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { cleanupTicketSummaries, requestTicketSummary, runTicketSummaryJob, ticketSummary } from '@/modules/hda/api/summary';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { getTicket } from '@/modules/hdt/api';
import { ticketSolutionSource, ticketThreadFacts } from '@/modules/hdt/api/solution-source';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Сводка переписки для сотрудника (веха CMP1-1, часть Б; решение 0350, поправка 14.3 ТЗ). В модель уходят только
// тема, описание и публичные сообщения открытого обращения после очистки; заметки и вложения не уходят. Сводку видит
// только сотрудник; организация с выключенной AI-обработкой ничего не отправляет; новое публичное сообщение делает
// сводку устаревшей; строки старше 24 часов удаляются.

const SYSTEM: SystemActor = { type: 'system', job: 'ai.ticket_summary' };
let f: Fixture;
let jobs: MemoryJobQueue;
let stub: StubAiClient;

beforeEach(async () => {
  f = await seedTwoOrgs();
  jobs = new MemoryJobQueue();
  setJobQueueForTests(jobs);
  stub = new StubAiClient();
  setAiClientForTests(stub);
  await pools.root.query(`delete from hda_ticket_summaries`);
  await pools.root.query(`delete from hda_runs`);
  await pools.root.query(`delete from hdc_rate_limits`);
  await pools.root.query(`delete from hdc_settings where code like 'ai.%'`);
  await pools.root.query(`update hdt_tickets set status = 'in_progress' where ticket_id = $1`, [ticket().ticketId]);
});
afterEach(() => {
  setAiClientForTests();
  setJobQueueForTests(null);
});

const ticket = () => f.tickets.aOrg;
async function message(role: 'client' | 'staff', body: string, internal = false): Promise<void> {
  await pools.root.query(`insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal) values ($1, $2, $3, $4, $5, $6)`, [
    f.orgA.orgId,
    ticket().ticketId,
    role === 'client' ? f.aUser.userId : f.l1.userId,
    role,
    body,
    internal,
  ]);
}
/** Публичная переписка обращения ровно из count сообщений клиента и сотрудника: затравка уже может их содержать. */
async function conversation(count = 6): Promise<void> {
  const { n } = (
    await pools.root.query(`select count(*)::int as n from hdt_ticket_messages where ticket_id = $1 and not is_internal and not is_auto and author_type in ('client', 'staff')`, [ticket().ticketId])
  ).rows[0];
  for (let i = 0; i < count - n; i += 1) await message(i % 2 ? 'staff' : 'client', `ПУБЛИЧНОЕ-${i}`);
}
const view = (role = f.l1) => ticketSummary(staffCtx(role), { ticketId: ticket().ticketId, locale: 'ru' });

test('сводка: только сотруднику, в модель уходит публичная переписка без заметок и имён, ответ по схеме', async () => {
  const author = (await pools.root.query(`select email, name from auth."user" where id = $1`, [f.aUser.userId])).rows[0];
  await conversation(10);
  await message('staff', 'ЗАМЕТКА-СЕКРЕТ', true);
  await message('client', `Подпись: ${author.name}, ${author.email}`);
  expect(await view()).toEqual({ canRequest: true, current: null });

  const { summaryId } = await requestTicketSummary(staffCtx(f.l1), { ticketId: ticket().ticketId, locale: 'ru' });
  expect(jobs.sent.filter((j) => j.name === 'ai.ticket_summary').map((j) => j.data)).toEqual([{ summaryId }]);
  expect((await view()).current).toEqual({ status: 'pending', summary: null });
  // Повтор для того же состояния переписки: та же строка, второго задания нет.
  expect(await requestTicketSummary(staffCtx(f.l1), { ticketId: ticket().ticketId, locale: 'ru' })).toEqual({ summaryId });
  expect(jobs.sent.filter((j) => j.name === 'ai.ticket_summary')).toHaveLength(1);

  expect(await runTicketSummaryJob(SYSTEM, { summaryId })).toBe('ready');
  const sent = stub.calls[0]!;
  expect(sent.data).toContain('ПУБЛИЧНОЕ-0');
  for (const forbidden of ['ЗАМЕТКА-СЕКРЕТ', author.email, author.name, f.orgA.name]) expect(sent.data, forbidden).not.toContain(forbidden);
  expect(sent.model).toBe('claude-haiku-5-5');
  expect((await pools.root.query(`select purpose, user_id from hda_runs`)).rows).toEqual([{ purpose: 'ticket_summary', user_id: f.l1.userId }]);
  expect((await view()).current).toEqual({ status: 'ready', summary: { asks: 'Клиент просит провести накладную.', done: 'Сотрудник предложил пересчитать остаток.', open: ['Проверить остаток после пересчёта.'] } });

  // Клиент не видит ни строки сводки, ни сводки в обращении; в переписку сводка не попала.
  expect((await asActor(pools.app, f.aUser.actor, (c) => c.query(`select * from hda_ticket_summaries`))).rowCount).toBe(0);
  expect(JSON.stringify(await getTicket(await clientCtx(f.aUser), ticket().number))).not.toContain('Клиент просит');
  // Новое публичное сообщение делает сводку устаревшей: снова кнопка.
  await message('client', 'Новое сообщение');
  expect(await view()).toEqual({ canRequest: true, current: null });
});

test('сводка: короткая переписка, закрытое обращение, product, выключенная AI-обработка и неверный ввод отклоняются', async () => {
  await conversation(5);
  expect(await view()).toEqual({ canRequest: false, current: null });
  await expect(requestTicketSummary(staffCtx(f.l1), { ticketId: ticket().ticketId, locale: 'ru' })).rejects.toMatchObject({ code: 'invalid_input' });
  await message('client', 'шестое');
  expect((await view()).canRequest).toBe(true);
  await expect(requestTicketSummary(staffCtx(await staffWithRole('product')), { ticketId: ticket().ticketId, locale: 'ru' })).rejects.toMatchObject({ code: 'forbidden' });
  expect(await view(await staffWithRole('product'))).toEqual({ canRequest: false, current: null });
  await expect(requestTicketSummary(staffCtx(f.l1), { ticketId: ticket().ticketId, locale: 'de' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(requestTicketSummary({ actor: f.aUser.actor } as never, { ticketId: ticket().ticketId, locale: 'ru' })).rejects.toMatchObject({ code: 'forbidden' });

  await pools.root.query(`update hdu_organizations set is_ai_enabled = false where org_id = $1`, [f.orgA.orgId]);
  expect((await view()).canRequest).toBe(false);
  await expect(requestTicketSummary(staffCtx(f.l1), { ticketId: ticket().ticketId, locale: 'ru' })).rejects.toMatchObject({ code: 'ai_disabled' });
  await pools.root.query(`update hdu_organizations set is_ai_enabled = true, ai_consent_on = current_date, ai_consent_ref = 'Тестовое согласие ' || clock_timestamp()::text where org_id = $1`, [f.orgA.orgId]);

  // Запрос поставлен, а обращение решили до задания: модель не вызывается.
  const { summaryId } = await requestTicketSummary(staffCtx(f.l1), { ticketId: ticket().ticketId, locale: 'ru' });
  await pools.root.query(`update hdt_tickets set status = 'resolved', resolved_on = now(), resolution_type = 'solved' where ticket_id = $1`, [ticket().ticketId]);
  expect(await runTicketSummaryJob(SYSTEM, { summaryId })).toBe('failed');
  expect(stub.calls).toHaveLength(0);
  expect(await view()).toEqual({ canRequest: false, current: null });
});

test('сводка: AI-обработку выключили после запроса - задание ничего не отправляет; сбой модели даёт повтор', async () => {
  await conversation();
  const { summaryId } = await requestTicketSummary(staffCtx(f.l1), { ticketId: ticket().ticketId, locale: 'ru' });
  await pools.root.query(`update hdu_organizations set is_ai_enabled = false where org_id = $1`, [f.orgA.orgId]);
  expect(await runTicketSummaryJob(SYSTEM, { summaryId })).toBe('failed');
  expect(stub.calls).toHaveLength(0);
  await pools.root.query(`update hdu_organizations set is_ai_enabled = true, ai_consent_on = current_date, ai_consent_ref = 'Тестовое согласие ' || clock_timestamp()::text where org_id = $1`, [f.orgA.orgId]);
  expect((await view()).current).toEqual({ status: 'failed', summary: null });
  // Неудачную сводку повторное нажатие ставит снова; ответ не по схеме тоже "не получилось".
  setAiClientForTests((stub = new StubAiClient(() => ({ asks: '', done: 'x', open: [] }))));
  await requestTicketSummary(staffCtx(f.l1), { ticketId: ticket().ticketId, locale: 'ru' });
  expect(jobs.sent.filter((j) => j.name === 'ai.ticket_summary')).toHaveLength(2);
  expect(await runTicketSummaryJob(SYSTEM, { summaryId })).toBe('failed');
});

test('сводки старше 24 часов удаляются', async () => {
  await conversation();
  const { summaryId } = await requestTicketSummary(staffCtx(f.l1), { ticketId: ticket().ticketId, locale: 'ru' });
  const { summaryId: fresh } = await requestTicketSummary(staffCtx(f.l1), { ticketId: ticket().ticketId, locale: 'en' });
  await pools.root.query(`begin; set local session_replication_role = replica; update hda_ticket_summaries set created_on = now() - interval '25 hours' where summary_id = '${summaryId}'; commit`);
  expect(await cleanupTicketSummaries({ type: 'system', job: 'ai.budget' })).toBe(1);
  expect((await pools.root.query(`select summary_id from hda_ticket_summaries`)).rows.map((r) => r.summary_id)).toEqual([fresh]);
});

test('сводка "готовится" дольше 3 минут считается потерянной: повторное нажатие ставит задание снова (HDA1, часть А)', async () => {
  await conversation();
  const { summaryId } = await requestTicketSummary(staffCtx(f.l1), { ticketId: ticket().ticketId, locale: 'ru' });
  // Свежая строка "готовится": повтор задание не ставит.
  await requestTicketSummary(staffCtx(f.l1), { ticketId: ticket().ticketId, locale: 'ru' });
  expect(jobs.sent.filter((j) => j.name === 'ai.ticket_summary')).toHaveLength(1);
  await pools.root.query(`begin; set local session_replication_role = replica; update hda_ticket_summaries set modified_on = now() - interval '4 minutes' where summary_id = '${summaryId}'; commit;`);
  expect((await requestTicketSummary(staffCtx(f.l1), { ticketId: ticket().ticketId, locale: 'ru' })).summaryId).toBe(summaryId);
  expect(jobs.sent.filter((j) => j.name === 'ai.ticket_summary')).toHaveLength(2);
});

test('сводка (HDA1, часть В): имя сотрудника портала, который в обращении не участвует, тоже не уходит в модель', async () => {
  const other = await staffWithRole('agent_l2');
  const name = 'Дилшод Рахимов';
  await pools.root.query(`update auth."user" set name = $2 where id = $1`, [other.userId, name]);
  await conversation();
  await message('staff', `Передал обращение коллеге ${name} из второй линии`);
  const { summaryId } = await requestTicketSummary(staffCtx(f.l1), { ticketId: ticket().ticketId, locale: 'ru' });
  expect(await runTicketSummaryJob(SYSTEM, { summaryId })).toBe('ready');
  const sent = stub.calls[0]!.data;
  expect(sent).toContain('Передал обращение коллеге');
  for (const word of name.split(/\s+/).filter((w) => w.length >= 3)) expect(sent, word).not.toContain(word);
});

// HDA2, часть Г, М13 (решение 0568): сводку ищут по числу сообщений; после нового сообщения старая строка на экран не
// выйдет, и считать её незачем.
test('HDA2 М13: новое сообщение после запроса сводки: failed без вызова модели', async () => {
  await conversation();
  const { summaryId } = await requestTicketSummary(staffCtx(f.l1), { ticketId: ticket().ticketId, locale: 'ru' });
  await message('client', 'Ещё одно сообщение после запроса сводки');
  expect(await runTicketSummaryJob(SYSTEM, { summaryId })).toBe('failed');
  expect(stub.calls).toHaveLength(0);
});

// HDA2, часть Д, М4 (решение 0568): блок сводки считает сообщения без чтения текстов; итог прежний и при 500 сообщениях.
test('HDA2 М4: 500 сообщений: факты переписки без текстов дают то же число, блок сводки находит готовую сводку', async () => {
  await pools.root.query(
    `insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal)
     select $1, $2, $3, 'client', 'сообщение ' || g, false from generate_series(1, 500) g`,
    [f.orgA.orgId, ticket().ticketId, f.aUser.userId],
  );
  await message('staff', 'ЗАМЕТКА', true);
  const facts = await ticketThreadFacts(staffCtx(f.l1).actor, { ticketId: ticket().ticketId });
  const full = await ticketSolutionSource(staffCtx(f.l1).actor, { ticketId: ticket().ticketId });
  expect(facts?.publicMessages).toBe(full?.messages.length);
  expect(facts?.publicMessages).toBeGreaterThanOrEqual(500);
  const { summaryId } = await requestTicketSummary(staffCtx(f.l1), { ticketId: ticket().ticketId, locale: 'ru' });
  expect(await runTicketSummaryJob(SYSTEM, { summaryId })).toBe('ready');
  expect((await view()).current?.status).toBe('ready');
});

// HDA2, часть Д, М3 (решение 0568): итог сводки (готово или не получилось) шлёт сигнал потока обращения только
// сотрудникам: страница перечитывается по нему, а не по таймеру.
test('HDA2 М3: готовая сводка шлёт сигнал потока обращения для сотрудников', async () => {
  await conversation();
  const { summaryId } = await requestTicketSummary(staffCtx(f.l1), { ticketId: ticket().ticketId, locale: 'ru' });
  const client = await pools.root.connect();
  const got: string[] = [];
  client.on('notification', (n) => void (n.channel === 'hub_tickets' && n.payload && got.push(n.payload)));
  await client.query('listen hub_tickets');
  try {
    expect(await runTicketSummaryJob(SYSTEM, { summaryId })).toBe('ready');
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(got).toContain(`e:${ticket().ticketId}:s`);
  } finally {
    await client.query('unlisten hub_tickets');
    client.release();
  }
});
