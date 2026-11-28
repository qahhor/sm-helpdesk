import { beforeEach, expect, test } from 'vitest';
import { pilotSummary, setPilotOrg } from '@/modules/hdt/api/metrics';
import { markKnowledge } from '@/modules/hdt/api/knowledge-mark';
import { mergeCandidate } from '@/modules/hda/api/candidate-actions';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Второе число решения ТЗ 83 в сводке пилота (план W9, задача 4, решение 0184): доля обращений-вопросов пилотных
// организаций периода, на которые ответ уже был в знаниях. Признаки: (а) помощник ответил решением, (б) сотрудник
// ответил клиенту ссылкой на решение для клиентов, (в) кандидат из обращения объединён с решением, (г) сотрудник
// отметил "ответ уже был в знаниях". Решение должно быть для клиентов, опубликовано раньше создания обращения и
// выросло не из этого обращения: источник старше первой публикации (источник, добавленный объединением кандидата
// после публикации, обращение не исключает). Каждый тест собирает свой набор и сверяет долю, основание и разбивку.

const NOW = new Date();
const HUB = process.env.HUB_URL as string;
const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
let f: Fixture;

beforeEach(async () => {
  f = await seedTwoOrgs();
  await pools.root.query(`delete from hdc_settings where code = 'pilot.org_ids'`);
  await pools.root.query(`delete from hda_candidate_sources`);
  await pools.root.query(`delete from hda_solution_candidates`);
  await setPilotOrg(staffCtx(f.adminStaff), { orgId: f.orgA.orgId, pilot: true });
});

/** Запись с заданными датами: служебные триггеры (отметки времени) на время записи выключены. */
async function raw(text: string, params: unknown[]): Promise<{ rows: Record<string, unknown>[] }> {
  const client = await pools.root.connect();
  try {
    await client.query('begin');
    await client.query('set local session_replication_role = replica');
    const out = await client.query(text, params);
    await client.query('commit');
    return out;
  } finally {
    client.release();
  }
}

type Ticket = { ticketId: string; number: number; orgId: string };

/** Обращение, созданное days дней назад (по умолчанию сутки назад, внутри периода 7 дней). */
async function ticket(opts: { org?: 'A' | 'B'; type?: 'question' | 'bug' | 'service_request'; days?: number; telegram?: boolean } = {}): Promise<Ticket> {
  const orgId = opts.org === 'B' ? f.orgB.orgId : f.orgA.orgId;
  const authorId = opts.org === 'B' ? f.bUser.userId : f.aUser.userId;
  const { rows } = await raw(
    `insert into hdt_tickets (org_id, author_id, type, impact, priority, title, description, locale, source, intake_channel, created_on)
     values ($1, $2, $3, 'minor', 'p4', 'Вопрос о накладной', 'Как распечатать накладную', 'ru', $4, $5, $6) returning ticket_id, number`,
    [orgId, authorId, opts.type ?? 'question', opts.telegram ? 'staff' : 'portal', opts.telegram ? 'telegram' : null, ago(opts.days ?? 1)],
  );
  return { ticketId: rows[0]!.ticket_id as string, number: Number(rows[0]!.number), orgId };
}

type Solution = { articleId: string; number: number; slug: string };

/** Решение с опубликованной копией (published: дней назад; null: без публикации) и, если задано, источником. */
async function solution(opts: { audience?: 'clients' | 'internal'; published?: number | null; from?: Ticket } = {}): Promise<Solution> {
  const audience = opts.audience ?? 'clients';
  const article = (await pools.root.query(`insert into hdk_articles (audience, original_locale) values ($1, 'ru') returning article_id, number`, [audience])).rows[0];
  const doc = JSON.stringify({ version: 1, blocks: [] });
  const version = (await pools.root.query(`insert into hdk_article_versions (article_id, locale, number, title, doc, state) values ($1, 'ru', 1, 'Накладная', $2, 'published') returning version_id`, [article.article_id, doc])).rows[0];
  const slug = 'nakladnaya';
  if (opts.published !== null)
    await pools.root.query(
      `insert into hdk_published (article_id, article_number, locale, version_id, audience, title, doc, body_text, slug, original_locale, published_on) values ($1, $2, 'ru', $3, $4, 'Накладная', $5, 'x', $6, 'ru', $7)`,
      [article.article_id, article.number, version.version_id, audience, doc, slug, ago(opts.published ?? 3)],
    );
  // Источник происхождения записан до публикации, как при создании решения из обращения или кандидата.
  if (opts.from)
    await raw(`insert into hdk_article_sources (org_id, article_id, ticket_id, created_on) values ($1, $2, $3, $4)`, [
      opts.from.orgId,
      article.article_id,
      opts.from.ticketId,
      ago((opts.published ?? 3) + 0.1),
    ]);
  return { articleId: article.article_id, number: Number(article.number), slug };
}

const link = (s: Solution, lang = 'ru') => `${HUB}/${lang}/help/a/${s.number}-${s.slug}`;

async function message(t: Ticket, body: string, opts: { internal?: boolean; author?: 'staff' | 'client' } = {}): Promise<void> {
  const author = opts.author ?? 'staff';
  await pools.root.query(`insert into hdt_ticket_messages (org_id, ticket_id, author_id, author_type, body, is_internal) values ($1, $2, $3, $4, $5, $6)`, [
    t.orgId,
    t.ticketId,
    author === 'staff' ? f.l1.userId : f.aUser.userId,
    author,
    body,
    opts.internal ?? false,
  ]);
}

const aiRun = (t: Ticket, s: Solution) =>
  pools.root.query(`insert into hda_runs (org_id, purpose, model, outcome, decision, ticket_id, solution_id) values ($1, 'first_line', 'claude-sonnet-5-5', 'ok', 'answer', $2, $3)`, [t.orgId, t.ticketId, s.articleId]);

/** Кандидат из обращения t. merged: настоящее объединение сотрудником (mergeCandidate добавляет t в источники
 * решения s); accepted: кандидат принят в решение s, строка как после candidateToDraft без источников решения. */
async function candidate(t: Ticket, s: Solution, status: 'merged' | 'accepted' = 'merged'): Promise<void> {
  const c = (await pools.root.query(`insert into hda_solution_candidates (locale, title, status) values ('ru', 'Кандидат', 'new') returning candidate_id`)).rows[0];
  await pools.root.query(`insert into hda_candidate_sources (org_id, candidate_id, ticket_id) values ($1, $2, $3)`, [t.orgId, c.candidate_id, t.ticketId]);
  if (status === 'merged') await mergeCandidate(staffCtx(f.care), { id: c.candidate_id, articleNumber: s.number });
  else await pools.root.query(`update hda_solution_candidates set status = 'accepted', article_id = $1, decided_on = now() where candidate_id = $2`, [s.articleId, c.candidate_id]);
}

async function share() {
  const summary = await pilotSummary(staffCtx(f.care), { period: '7' }, NOW);
  const row = summary.rows.find((r) => r.key === 'knowledge_share');
  return { value: row?.value === null || row?.value === undefined ? null : Math.round(row.value * 10) / 10, base: row?.base, parts: row?.parts, rule83: summary.rule83, target: row?.target };
}

test('base is pilot questions of the period without merged duplicates; bug and service_request tickets are not in the base', async () => {
  const s = await solution();
  const plain = await ticket();
  const linked = await ticket();
  await message(linked, `Ответ: ${link(s)}`);
  // Вне основания: дубль, ошибка, запрос на обслуживание, обращение до периода, организация вне пилота.
  const duplicate = await ticket();
  await message(duplicate, link(s));
  await pools.root.query(`update hdt_tickets set merged_into_id = $1 where ticket_id = $2`, [plain.ticketId, duplicate.ticketId]);
  for (const type of ['bug', 'service_request'] as const) await message(await ticket({ type }), link(s));
  await message(await ticket({ days: 30 }), link(s));
  await message(await ticket({ org: 'B' }), link(s));
  const got = await share();
  expect(got).toMatchObject({ value: 50, base: 2, target: null, parts: { ai: 0, link: 1, merged: 0, marked: 0 } });
  // Организация Б в пилоте: её вопрос со ссылкой входит.
  await setPilotOrg(staffCtx(f.adminStaff), { orgId: f.orgB.orgId, pilot: true });
  expect(await share()).toMatchObject({ base: 3, parts: { link: 2 } });
});

test('AI answer with a published solution counts: solution of the ticket or a first line run with a solution', async () => {
  const s = await solution();
  const byTicket = await ticket();
  await pools.root.query(`update hdt_tickets set solution_id = $1 where ticket_id = $2`, [s.articleId, byTicket.ticketId]);
  await aiRun(await ticket(), s);
  await ticket();
  expect(await share()).toMatchObject({ value: 66.7, base: 3, parts: { ai: 2, link: 0, merged: 0, marked: 0 } });
});

test('staff public reply with a help link to a solution published before the ticket counts in any locale', async () => {
  const s = await solution();
  await message(await ticket(), `Посмотрите решение: ${link(s, 'uz')}`);
  await message(await ticket(), `See ${link(s, 'en')}.`);
  expect(await share()).toMatchObject({ value: 100, base: 2, parts: { link: 2 } });
});

test('link in an internal note, in a client message or to another host does not count', async () => {
  const s = await solution();
  await message(await ticket(), link(s), { internal: true });
  await message(await ticket(), link(s), { author: 'client' });
  await message(await ticket(), `https://evil.example/ru/help/a/${s.number}-${s.slug}`);
  expect(await share()).toMatchObject({ value: 0, base: 3, parts: { ai: 0, link: 0, merged: 0, marked: 0 } });
});

test('only solutions for clients count: internal or unpublished solutions do not', async () => {
  const internal = await solution({ audience: 'internal' });
  const unpublished = await solution({ published: null });
  const t1 = await ticket();
  await message(t1, link(internal));
  await aiRun(t1, internal);
  await candidate(t1, internal);
  const t2 = await ticket();
  await message(t2, link(unpublished));
  await aiRun(t2, unpublished);
  expect(await share()).toMatchObject({ value: 0, base: 2 });
});

test('solution published after the ticket does not count by any sign', async () => {
  const late = await solution({ published: 0.5 });
  const t = await ticket();
  await message(t, link(late));
  await aiRun(t, late);
  await candidate(t, late);
  await pools.root.query(`update hdt_tickets set solution_id = $1 where ticket_id = $2`, [late.articleId, t.ticketId]);
  expect(await share()).toMatchObject({ value: 0, base: 1, parts: { ai: 0, link: 0, merged: 0, marked: 0 } });
});

test('solution created from this ticket does not count by any sign, but counts for another ticket', async () => {
  const t = await ticket();
  const own = await solution({ from: t });
  await message(t, link(own));
  await aiRun(t, own);
  await candidate(t, own);
  expect(await share()).toMatchObject({ value: 0, base: 1 });
  await message(await ticket(), link(own));
  expect(await share()).toMatchObject({ value: 50, base: 2, parts: { link: 1 } });
});

test('merged candidate source counts, an accepted candidate does not', async () => {
  const s = await solution();
  await candidate(await ticket(), s, 'merged');
  await candidate(await ticket(), s, 'accepted');
  expect(await share()).toMatchObject({ value: 50, base: 2, parts: { merged: 1, ai: 0, link: 0, marked: 0 } });
});

test('merge by staff adds the ticket to solution sources, yet merge, link and mark of that solution still count', async () => {
  const s = await solution();
  const t = await ticket();
  await candidate(t, s, 'merged');
  const sources = (await pools.root.query(`select ticket_id from hdk_article_sources where article_id = $1`, [s.articleId])).rows;
  expect(sources).toEqual([{ ticket_id: t.ticketId }]);
  expect(await share()).toMatchObject({ value: 100, base: 1, parts: { merged: 1, link: 0 } });
  await message(t, `Ответ: ${link(s)}`);
  await markKnowledge(staffCtx(f.l1), { number: t.number, solution: s.number });
  expect(await share()).toMatchObject({ value: 100, base: 1, parts: { merged: 1, link: 1, marked: 1 } });
});

test('staff mark "answer was already in knowledge" counts', async () => {
  const s = await solution();
  const t = await ticket();
  await ticket();
  await markKnowledge(staffCtx(f.l1), { number: t.number, solution: s.number });
  expect(await share()).toMatchObject({ value: 50, base: 2, parts: { marked: 1 } });
});

test('ticket with two signs counts once', async () => {
  const s = await solution();
  const t = await ticket();
  await message(t, link(s));
  await aiRun(t, s);
  await candidate(t, s);
  await markKnowledge(staffCtx(f.l1), { number: t.number, solution: s.number });
  expect(await share()).toMatchObject({ value: 100, base: 1, parts: { ai: 1, link: 1, merged: 1, marked: 1 } });
});

test('no questions: value is empty, rule 83 hint is absent', async () => {
  // В наборе seedTwoOrgs только ошибки: вопросов нет.
  expect(await share()).toMatchObject({ value: null, base: 0, rule83: null });
});

test('rule 83 hint names Telegram first when telegram_share is greater, otherwise stage 2', async () => {
  const s = await solution();
  // Обращений организации А: три ошибки набора и один вопрос из Telegram. Telegram 25%, вопросов с ответом 0%.
  const q = await ticket({ telegram: true });
  expect(await share()).toMatchObject({ value: 0, rule83: 'telegram' });
  // Вопрос получил ответ ссылкой: 100% против 25%, сначала этап 2.
  await message(q, link(s));
  expect(await share()).toMatchObject({ value: 100, rule83: 'stage2' });
});

test('summary carries numbers only: no message bodies or solution links', async () => {
  const s = await solution();
  await message(await ticket(), `Секретный ответ ${link(s)}`);
  const json = JSON.stringify(await pilotSummary(staffCtx(f.care), { period: '7' }, NOW));
  expect(json).not.toContain('Секретный');
  expect(json).not.toContain('/help/a/');
});
