import { expect, test } from 'vitest';
import { listAttention } from '@/modules/hdk/api/attention';
import { documentReview, importReview, searchReview } from '@/modules/hdk/api/content-review';
import { rootWithoutTriggers } from './helpers/agent';
import { staffCtx } from './helpers/auth';
import { captureQueries } from './helpers/bulk';
import { asActor, pools } from './helpers/db';
import { member } from './helpers/kb-flow';
import { seedEverything } from './isolation/seed-everything';

// Список "Статьи, требующие внимания" (веха K8, часть 2а, поток А, задача 5; ТЗ KB-53; план K8-2, решения 8, 9).
// Одна строка на статью, причины: требует проверки, плохие исходы по порогу, открытые замечания проверки качества,
// битые ссылки, устаревший перевод, обращения после чтения (не меньше 5 за 30 дней и не меньше 20% показов), нет
// просмотров 180 дней. Видит сотрудник с уровнем 2 в пространстве статьи. Новой таблицы нет.

async function setup() {
  const f = await seedEverything();
  for (const table of ['hdk_quality_findings', 'hdk_link_checks', 'hdk_deflection_events', 'hdk_article_views']) await pools.root.query(`delete from ${table}`);
  await rootWithoutTriggers(`update hdk_articles set needs_review_reason = null, needs_review_since = null, helped_count = 0, not_helped_count = 0`);
  await rootWithoutTriggers(`update hdk_published set is_outdated = false`);
  const a = (await pools.root.query(`select article_id, number, space_id from hdk_articles where audience = 'clients' limit 1`)).rows[0];
  const ctx = staffCtx(f.adminStaff);
  const reasons = async (input: Record<string, unknown> = {}) =>
    Object.fromEntries((await listAttention(ctx, input)).map((row) => [row.number, row.reasons]));
  return { f, a: { id: a.article_id as string, number: Number(a.number), spaceId: a.space_id as string }, ctx, reasons };
}

test('MET1: поиск разделяет пустые выдачи и отсутствие перехода без текста запроса', async () => {
  const { ctx } = await setup();
  // Триггер штампа заменяет дату записи текущей. Здесь проверяются точные границы прошлых суток.
  await rootWithoutTriggers(`insert into hdk_search_log (query_clean, locale, actor_kind, zone, results_count, created_on)
    values ('пример', 'uz', 'public', 'site', 0, '2026-01-01T07:00:00Z'),
           ('пример', 'uz', 'public', 'site', 2, '2026-01-01T08:00:00Z'),
           ('пример', 'uz', 'public', 'site', 1, '2026-01-02T00:00:00Z')`);
  expect(await searchReview(ctx, { from: new Date('2026-01-01'), to: new Date('2026-01-02') }))
    .toEqual([{ zone: 'site', locale: 'uz', total: 2, empty: 1, ignored: 1, observed: 1 }]);
});

test('MET1: две причины у одной статьи не удваивают реестр и проверку', async () => {
  const { a, ctx, f } = await setup();
  const before = await documentReview(ctx, {});
  await rootWithoutTriggers("update hdk_articles set needs_review_reason = 'manual', needs_review_since = now(), helped_count = 2, not_helped_count = 9 where article_id = $1", [a.id]);
  const after = await documentReview(ctx, { filter: 'needs_review' });
  expect(after.total).toBe(before.total);
  expect(after.matched).toBe(1);
  expect(after.items[0]?.number).toBe(a.number);
  expect(after.items[0]?.reasons).toEqual(expect.arrayContaining(['needs_review', 'bad_outcomes']));
  await expect(importReview(staffCtx(f.l1), {})).rejects.toMatchObject({ code: 'forbidden' });
});

test('each reason on its own makes the article listed; without reasons the list is empty', async () => {
  const { a, reasons } = await setup();
  expect(await reasons()).toEqual({});

  await rootWithoutTriggers(`update hdk_articles set needs_review_reason = 'manual', needs_review_since = now() where article_id = $1`, [a.id]);
  expect(await reasons()).toEqual({ [a.number]: ['needs_review'] });
  await rootWithoutTriggers(`update hdk_articles set needs_review_reason = null, needs_review_since = null where article_id = $1`, [a.id]);

  await rootWithoutTriggers(`update hdk_articles set helped_count = 2, not_helped_count = 9 where article_id = $1`, [a.id]);
  expect(await reasons()).toEqual({ [a.number]: ['bad_outcomes'] });
  await rootWithoutTriggers(`update hdk_articles set helped_count = 0, not_helped_count = 0 where article_id = $1`, [a.id]);

  const version = (await pools.root.query(`select version_id from hdk_article_versions where article_id = $1 limit 1`, [a.id])).rows[0].version_id;
  const report = (await pools.root.query(`select report_id from hdk_quality_reports where article_id = $1 limit 1`, [a.id])).rows[0].report_id;
  await pools.root.query(`insert into hdk_quality_findings (report_id, article_id, block_id, block_hash, source, kind, text, order_no) values ($1, $2, 'pblock0001', '0000000000000a', 'model', 'clarity', 'Неясно', 0)`, [report, a.id]);
  expect(await reasons()).toEqual({ [a.number]: ['quality'] });
  await pools.root.query(`delete from hdk_quality_findings`);

  await pools.root.query(`insert into hdk_link_checks (article_id, locale, version_id, block_id, url, kind, state, http_status) values ($1, 'ru', $2, 'pblock0001', 'https://docs.smartup.uz/a', 'external', 'broken', 404)`, [a.id, version]);
  expect(await reasons()).toEqual({ [a.number]: ['broken_links'] });
  await pools.root.query(`delete from hdk_link_checks`);

  await rootWithoutTriggers(`update hdk_published set is_outdated = true where article_id = $1`, [a.id]);
  expect(await reasons()).toEqual({ [a.number]: ['outdated_translation'] });
  await rootWithoutTriggers(`update hdk_published set is_outdated = false where article_id = $1`, [a.id]);
});

test('tickets after reading: at least 5 in 30 days and at least 20% of suggestion shows', async () => {
  const { f, a, reasons } = await setup();
  let n = 0;
  const session = (outcome: string, opened: boolean, days = 1) => {
    n += 1;
    return rootWithoutTriggers(
      `insert into hdk_deflection_events (org_id, user_id, session_id, query_hash, shown_article_ids, opened_article_ids, outcome, created_on)
       values ($1, $2, $3, repeat('a', 64), $4, $5, $6, now() - make_interval(days => ${days}))`,
      [f.orgA.orgId, f.aUser.userId, `019ac000-0000-7000-8000-${String(n).padStart(12, '0')}`, [a.id], opened ? [a.id] : [], outcome],
    );
  };
  for (let i = 0; i < 4; i += 1) await session('ticket_created', true);
  // Обращение без открытия статьи и старше 30 дней не считается.
  await session('ticket_created', false);
  await session('ticket_created', true, 40);
  expect(await reasons()).toEqual({});
  await session('ticket_created', true);
  // 5 из 6 показов за 30 дней.
  expect(await reasons()).toEqual({ [a.number]: ['tickets_after_reading'] });
  // Показов стало 26: 5 из 26 меньше 20%.
  for (let i = 0; i < 20; i += 1) await session('left', false);
  expect(await reasons()).toEqual({});
});

test('no views for 180 days: only for an article published long ago and after views have been counted that long', async () => {
  const { a, reasons } = await setup();
  await rootWithoutTriggers(`update hdk_published set published_on = now() - interval '200 days' where article_id = $1`, [a.id]);
  // Просмотры начали считать недавно: признака ещё нет.
  expect(await reasons()).toEqual({});
  const other = (await pools.root.query(`select article_id from hdk_articles where audience = 'internal' limit 1`)).rows[0].article_id;
  await pools.root.query(`insert into hdk_article_views (article_id, locale, zone, day, count) values ($1, 'ru', 'agent', current_date - 200, 1), ($1, 'ru', 'agent', current_date, 1)`, [other]);
  expect(await reasons()).toEqual({ [a.number]: ['no_views'] });
  // Просмотр автора в рабочем месте признак не гасит, просмотр читателя гасит.
  await pools.root.query(`insert into hdk_article_views (article_id, locale, zone, day, count) values ($1, 'ru', 'agent', current_date - 1, 4)`, [a.id]);
  expect(await reasons()).toEqual({ [a.number]: ['no_views'] });
  await pools.root.query(`insert into hdk_article_views (article_id, locale, zone, day, count) values ($1, 'ru', 'cabinet', current_date - 10, 1)`, [a.id]);
  expect(await reasons()).toEqual({});
});

test('level 2 in the article space, filters by reason, owner and space; several reasons on one row', async () => {
  const { a, reasons } = await setup();
  await rootWithoutTriggers(`update hdk_articles set needs_review_reason = 'expired', needs_review_since = now(), helped_count = 1, not_helped_count = 10 where article_id = $1`, [a.id]);
  expect(await reasons()).toEqual({ [a.number]: ['needs_review', 'bad_outcomes'] });
  expect(await reasons({ reason: 'bad_outcomes' })).toEqual({ [a.number]: ['needs_review', 'bad_outcomes'] });
  expect(await reasons({ reason: 'quality' })).toEqual({});
  expect(await reasons({ spaceCode: 'internal' })).toEqual({});
  expect(await reasons({ spaceCode: 'clients' })).toEqual({ [a.number]: ['needs_review', 'bad_outcomes'] });

  const reader = await member('product', 1);
  expect(await listAttention(staffCtx(reader), {})).toEqual([]);
  const author = await member('agent_l1', 2, ['clients']);
  expect((await listAttention(staffCtx(author), {})).map((row) => row.number)).toEqual([a.number]);
  expect(await listAttention(staffCtx(author), { mine: true })).toEqual([]);
  await pools.root.query(`update hdk_articles set owner_id = $2 where article_id = $1`, [a.id, author.userId]);
  expect((await listAttention(staffCtx(author), { mine: true })).map((row) => row.number)).toEqual([a.number]);
  await expect(listAttention(staffCtx(author), { reason: 'nope' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(listAttention({ actor: { type: 'client' } } as never, {})).rejects.toMatchObject({ code: 'forbidden' });
});

test('tickets after reading are counted for a staff member with level 0 in another space shown in the same sessions', async () => {
  const { f, a } = await setup();
  const internal = (await pools.root.query(`select article_id from hdk_articles where audience = 'internal' limit 1`)).rows[0].article_id as string;
  for (let i = 1; i <= 5; i += 1)
    await rootWithoutTriggers(
      `insert into hdk_deflection_events (org_id, user_id, session_id, query_hash, shown_article_ids, opened_article_ids, outcome, created_on)
       values ($1, $2, $3, repeat('a', 64), $4, $5, 'ticket_created', now() - interval '1 day')`,
      [f.orgA.orgId, f.aUser.userId, `019ac000-0000-7000-8000-${String(900 + i).padStart(12, '0')}`, [a.id, internal], [a.id]],
    );
  // Уровень 2 только в "Для клиентов": сессии со статьёй "Внутреннего" ему по политикам не видны, признак всё равно есть.
  const author = await member('agent_l1', 2, ['clients']);
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) select space_id, $1, 0 from hdk_spaces where code = 'internal'`, [author.userId]);
  expect((await asActor(pools.app, author.actor, (c) => c.query(`select 1 from hdk_deflection_events`))).rows).toEqual([]);
  expect((await listAttention(staffCtx(author), {})).map((row) => [row.number, row.reasons])).toEqual([[a.number, ['tickets_after_reading']]]);
});

test('HDK2 М23: причины, отбор, порядок и предел считает база; строк без причин код не получает', async () => {
  const { a, ctx } = await setup();
  const b = (await pools.root.query(`select article_id, number from hdk_articles where article_id <> $1 and status = 'active' order by number limit 1`, [a.id])).rows[0];
  await rootWithoutTriggers(`update hdk_articles set needs_review_reason = 'manual', needs_review_since = now(), modified_on = now() - interval '1 day' where article_id = $1`, [a.id]);
  await rootWithoutTriggers(`update hdk_articles set needs_review_reason = 'manual', needs_review_since = now(), helped_count = 1, not_helped_count = 10, modified_on = now() - interval '2 days' where article_id = $1`, [b.article_id]);
  const { result, queries } = await captureQueries(() => listAttention(ctx, {}));
  // Больше причин выше, при равенстве новее выше.
  expect(result.map((row) => [row.number, row.reasons])).toEqual([
    [Number(b.number), ['needs_review', 'bad_outcomes']],
    [a.number, ['needs_review']],
  ]);
  const main = queries.find((q) => /from hdk_articles a/.test(q.text))!;
  expect(main.text).toMatch(/order by[\s\S]*limit/);
  const active = Number((await pools.root.query(`select count(*) from hdk_articles where status = 'active'`)).rows[0].count);
  expect(active).toBeGreaterThan(2);
  const read = await asActor(pools.app, ctx.actor, (c) => c.query(main.text, main.values as unknown[]));
  expect(read.rowCount).toBe(2);
  expect((await listAttention(ctx, { reason: 'bad_outcomes' })).map((row) => row.number)).toEqual([Number(b.number)]);
});
