import { sql } from 'drizzle-orm';
import { beforeEach, expect, test } from 'vitest';
import { withActor } from '@/db/with-actor';
import { getTicket, listTickets } from '@/modules/hdt/api';
import { knowledgeMarkOf, markKnowledge, unmarkKnowledge } from '@/modules/hdt/api/knowledge-mark';
import { pilotSummary, setPilotOrg } from '@/modules/hdt/api/metrics';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Отметка сотрудника "ответ уже был в знаниях" (план W9, задача 4, ответ владельца на вопрос 2 от 28.11.2026; решение
// 0184): признак (г) второго числа решения ТЗ 83. Ставит и снимает сотрудник, который ведёт обращения, пока обращение
// не закрыто; выбор только из решений для клиентов, опубликованных раньше создания обращения и не из него самого.
// Каждая отметка и снятие пишутся в журнал аудита той же транзакцией. Клиент отметку не видит и не меняет.

const DAY = 86_400_000;
let f: Fixture;
let ticketNumber: number;
let ticketId: string;

/** Запись с заданными датами: служебные триггеры на время записи выключены. */
async function raw(text: string, params: unknown[]): Promise<void> {
  const client = await pools.root.connect();
  try {
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    await client.query(text, params);
    await client.query('commit');
  } finally {
    client.release();
  }
}

beforeEach(async () => {
  f = await seedTwoOrgs();
  await pools.root.query(`delete from hdc_settings where code = 'pilot.org_ids'`);
  ({ number: ticketNumber, ticketId } = f.tickets.aOrg);
  // Обращение-вопрос создано сутки назад: решения "до" публикуются раньше, "после" позже.
  await raw(`update hdt_tickets set type = 'question', created_on = $2 where ticket_id = $1`, [ticketId, new Date(Date.now() - DAY)]);
});

/** Решение с опубликованной копией days дней назад (null: без публикации). */
async function solution(opts: { audience?: 'clients' | 'internal'; days?: number | null; fromThisTicket?: boolean } = {}): Promise<number> {
  const audience = opts.audience ?? 'clients';
  const article = (await pools.root.query(`insert into hdk_articles (audience, original_locale) values ($1, 'ru') returning article_id, number`, [audience])).rows[0];
  const doc = JSON.stringify({ version: 1, blocks: [] });
  const version = (await pools.root.query(`insert into hdk_article_versions (article_id, locale, number, title, doc, state) values ($1, 'ru', 1, 'Накладная', $2, 'published') returning version_id`, [article.article_id, doc])).rows[0];
  if (opts.days !== null)
    await pools.root.query(
      `insert into hdk_published (article_id, article_number, locale, version_id, audience, title, doc, body_text, slug, original_locale, published_on) values ($1, $2, 'ru', $3, $4, 'Накладная', $5, 'x', 'nakladnaya', 'ru', $6)`,
      [article.article_id, article.number, version.version_id, audience, doc, new Date(Date.now() - (opts.days ?? 3) * DAY)],
    );
  // Источник происхождения записан до публикации (позже добавленный объединением кандидата не исключает обращение).
  if (opts.fromThisTicket)
    await raw(`insert into hdk_article_sources (org_id, article_id, ticket_id, created_on) values ($1, $2, $3, $4)`, [
      f.orgA.orgId,
      article.article_id,
      ticketId,
      new Date(Date.now() - ((opts.days ?? 3) + 0.1) * DAY),
    ]);
  return Number(article.number);
}

const columns = async () =>
  (await pools.root.query(`select a.number as article, t.knowledge_marked_by as by, t.knowledge_marked_on is not null as marked from hdt_tickets t left join hdk_articles a on a.article_id = t.knowledge_article_id where t.ticket_id = $1`, [ticketId])).rows[0];
const audit = async () => (await pools.root.query(`select action, actor_id, object_type, object_id, diff from hdc_audit_log where action like 'ticket.knowledge_%' order by created_on, audit_id`)).rows;

test('staff marks the answer that was already in knowledge and unmarks it, each with an audit row in the same transaction', async () => {
  const number = await solution();
  await markKnowledge(staffCtx(f.l1), { number: ticketNumber, solution: number });
  expect(await columns()).toEqual({ article: String(number), by: f.l1.userId, marked: true });
  expect(await knowledgeMarkOf(staffCtx(f.l1), ticketNumber)).toMatchObject({ solutionNumber: number, markedBy: { userId: f.l1.userId, name: f.l1.name } });
  // Повторная та же отметка ничего не пишет.
  await markKnowledge(staffCtx(f.l1), { number: ticketNumber, solution: number });
  await unmarkKnowledge(staffCtx(f.l1), { number: ticketNumber });
  expect(await columns()).toEqual({ article: null, by: null, marked: false });
  expect(await knowledgeMarkOf(staffCtx(f.l1), ticketNumber)).toBeNull();
  expect(await audit()).toEqual([
    { action: 'ticket.knowledge_marked', actor_id: f.l1.userId, object_type: 'ticket', object_id: ticketId, diff: { number: ticketNumber, solution: number } },
    { action: 'ticket.knowledge_unmarked', actor_id: f.l1.userId, object_type: 'ticket', object_id: ticketId, diff: { number: ticketNumber, solution: number } },
  ]);
});

test('the mark accepts a help link as well as a number; a ticket with the mark counts in knowledge_share', async () => {
  const number = await solution();
  await setPilotOrg(staffCtx(f.adminStaff), { orgId: f.orgA.orgId, pilot: true });
  const before = (await pilotSummary(staffCtx(f.care), { period: '7' })).rows.find((r) => r.key === 'knowledge_share');
  expect(before).toMatchObject({ value: 0, base: 1 });
  await markKnowledge(staffCtx(f.care), { number: ticketNumber, solution: `${process.env.HUB_URL}/uz/help/a/${number}-nakladnaya` });
  const after = (await pilotSummary(staffCtx(f.care), { period: '7' })).rows.find((r) => r.key === 'knowledge_share');
  expect(after).toMatchObject({ value: 100, base: 1, parts: { marked: 1 } });
});

test('only a solution for clients published before the ticket and not grown from it can be chosen', async () => {
  const refused = [
    await solution({ days: 0.5 }),
    await solution({ audience: 'internal' }),
    await solution({ days: null }),
    await solution({ fromThisTicket: true }),
    9_999_999,
  ];
  for (const number of refused) await expect(markKnowledge(staffCtx(f.l1), { number: ticketNumber, solution: number }), String(number)).rejects.toMatchObject({ code: 'not_found' });
  for (const bad of ['', 'abc', 0, -3, 'https://evil.example/ru/help/a/5-x'])
    await expect(markKnowledge(staffCtx(f.l1), { number: ticketNumber, solution: bad }), String(bad)).rejects.toMatchObject({ code: 'invalid_input' });
  expect(await columns()).toEqual({ article: null, by: null, marked: false });
  expect(await audit()).toEqual([]);
});

test('closed or merged ticket cannot be marked or unmarked', async () => {
  const number = await solution();
  await markKnowledge(staffCtx(f.l1), { number: ticketNumber, solution: number });
  await pools.root.query(`update hdt_tickets set status = 'closed', closed_on = now(), resolved_on = now() where ticket_id = $1`, [ticketId]);
  await expect(unmarkKnowledge(staffCtx(f.l1), { number: ticketNumber })).rejects.toMatchObject({ code: 'transition_refused' });
  await expect(markKnowledge(staffCtx(f.l1), { number: ticketNumber, solution: number })).rejects.toMatchObject({ code: 'transition_refused' });
  await pools.root.query(`update hdt_tickets set merged_into_id = $1 where ticket_id = $2`, [ticketId, f.tickets.aMine.ticketId]);
  await expect(markKnowledge(staffCtx(f.l1), { number: f.tickets.aMine.number, solution: number })).rejects.toMatchObject({ code: 'transition_refused' });
});

test('client, read-only staff and unknown tickets are refused; the client never sees the mark', async () => {
  const number = await solution();
  const client = await clientCtx(f.aUser);
  await expect(markKnowledge(client as never, { number: ticketNumber, solution: number })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(unmarkKnowledge(client as never, { number: ticketNumber })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(knowledgeMarkOf(client as never, ticketNumber)).rejects.toMatchObject({ code: 'forbidden' });
  const product = staffCtx(await staffWithRole('product'));
  await expect(markKnowledge(product, { number: ticketNumber, solution: number })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(markKnowledge(staffCtx(f.l1), { number: 999_999_999, solution: number })).rejects.toMatchObject({ code: 'not_found' });

  await markKnowledge(staffCtx(f.l1), { number: ticketNumber, solution: number });
  expect(JSON.stringify(await getTicket(client, ticketNumber))).not.toMatch(/knowledge/i);
  expect(JSON.stringify(await listTickets(client, {}))).not.toMatch(/knowledge/i);
  // База не даёт клиенту изменить отметку и в обход модуля.
  await expect(withActor(client.actor, (tx) => tx.execute(sql`update hdt_tickets set knowledge_article_id = null where ticket_id = ${ticketId}`))).rejects.toThrow();
  expect(await columns()).toMatchObject({ article: String(number), marked: true });
});

test('the database keeps the mark columns together and the author is the acting staff member', async () => {
  const number = await solution();
  await expect(pools.root.query(`update hdt_tickets set knowledge_marked_on = now() where ticket_id = $1`, [ticketId])).rejects.toThrow(/hdt_tickets_c23/);
  await markKnowledge(staffCtx(f.l1), { number: ticketNumber, solution: number });
  // Сотрудник не может записать отметку от чужого имени даже в обход модуля.
  await expect(withActor(staffCtx(f.care).actor, (tx) => tx.execute(sql`update hdt_tickets set knowledge_marked_by = ${f.l1.userId}, knowledge_marked_on = now() where ticket_id = ${ticketId}`))).rejects.toThrow(/от своего имени/);
});
