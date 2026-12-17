import { beforeEach, expect, test } from 'vitest';
import type { Actor, SystemActor } from '@/db/with-actor';
import { collectGaps, draftFromGap, GAP_KEEP_MONTHS, GAP_WINDOW_DAYS, gapRights, listGaps, setGapStatus } from '@/modules/hdk/api/gaps';
import { logSearch } from '@/modules/hdk/api/search-log';
import { listNotes } from '@/modules/hdk/api/staff-notes';
import { staffCtx } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { audit, member } from './helpers/kb-flow';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Веха K4, задача 5 (KB-26; SK4 шаг 5; ТЗ 18.8 строка 4402, 18.5 строка 4250; решение 9 плана K4; решение 0235):
// пробелы в знаниях. Ночная задача kb.gaps собирает темы из трёх источников: поиск без результата (журнал поиска и
// запросы подсказки), обращения, решённые без решения, и передачи помощника первой линии "нет решения". Тема это
// текст после маски данных, счёт за окно 90 суток пересчитывается заново: повтор задачи его не удваивает. Читает
// сотрудник с уровнем 2 хотя бы в одном пространстве, состояние меняет уровень 3; клиент и посетитель не видят
// ни одной строки.

let f: Fixture;
let moduleId: string;
const SYSTEM: SystemActor = { type: 'system', job: 'kb.gaps' };
const PUBLIC = { type: 'public' } as const;
const ZERO = { locale: 'ru', actorKind: 'public', zone: 'site', resultsCount: 0 } as const;
const rows = (actor: Actor, query: string, params: unknown[] = []) => asActor(pools.app, actor, (c) => c.query(query, params)).then((r) => r.rows);
const gaps = () => pools.root.query(`select source, topic, topic_key, count, status, module_id, locale, examples, last_seen_on, article_id from hdk_gaps order by source, topic_key`).then((r) => r.rows);
const doc = { version: 1 as const, blocks: [{ type: 'paragraph' as const, attrs: { id: 'gapdraft01' }, content: [{ type: 'text' as const, text: 'Что произошло' }] }] };

beforeEach(async () => {
  f = await seedTwoOrgs();
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ($1, '{"ru": "Касса"}') returning module_id`, [`gp-${Date.now()}-${Math.random()}`])).rows[0].module_id as string;
  // Обращения набора не решены: источником они не станут, пока тест их не решит.
  await pools.root.query(`delete from hdk_suggest_misses`);
});

/** Обращение решено без решения. */
const resolve = (ticketId: string, title: string, extra = '') =>
  pools.root.query(`update hdt_tickets set title = $2, status = 'resolved', resolved_on = now(), resolution_type = 'solved', module_id = $3 ${extra} where ticket_id = $1`, [ticketId, title, moduleId]);
/** Помощник первой линии передал обращение: решения нет. */
const handoff = (ticketId: string, orgId: string, reason = 'no_solution') =>
  pools.root.query(`insert into hda_runs (org_id, purpose, model, outcome, ticket_id, decision, handoff_reason) values ($1, 'first_line', 'stub-model', 'ok', $2, 'handoff', $3)`, [orgId, ticketId, reason]);

test('three sources give rows with a count and the last date, a repeat does not double the count', async () => {
  // Поиск без результата: три запроса одной темы (регистр, порядок слов), один с результатом и один промах подсказки.
  await logSearch({ ...ZERO, text: 'Как закрыть кассовую смену?' });
  await logSearch({ ...ZERO, text: 'кассовую смену закрыть' });
  await logSearch({ ...ZERO, actorKind: 'client', zone: 'portal', text: 'закрыть кассовую смену' });
  await logSearch({ ...ZERO, text: 'возврат товара от клиента', resultsCount: 4 });
  await pools.root.query(`insert into hdk_suggest_misses (session_id, locale, module_id, query_text) values (uuidv7(), 'uz', $1, 'chek chiqmayapti kassada')`, [moduleId]);
  // Обращения: одно решено без решения, второе решено с отметкой "ответ был в знаниях", третье не решено.
  await resolve(f.tickets.aOrg.ticketId, 'Не печатаются ценники на полку');
  await resolve(f.tickets.bOrg.ticketId, 'Не печатаются ценники: уже есть статья');
  const known = (await pools.root.query(`insert into hdk_articles (audience, original_locale) values ('clients', 'ru') returning article_id`)).rows[0].article_id;
  await pools.root.query(`update hdt_tickets set knowledge_article_id = $2, knowledge_marked_by = $3, knowledge_marked_on = now() where ticket_id = $1`, [f.tickets.bOrg.ticketId, known, f.l1.userId]);
  // Передачи помощника: "нет решения" дважды по одному обращению считается один раз; другая причина не считается.
  await pools.root.query(`update hdt_tickets set title = 'Не приходит код подтверждения' where ticket_id = $1`, [f.tickets.aMine.ticketId]);
  await handoff(f.tickets.aMine.ticketId, f.orgA.orgId);
  await handoff(f.tickets.aMine.ticketId, f.orgA.orgId);
  await handoff(f.tickets.aPrivate.ticketId, f.orgA.orgId, 'customer_request');

  expect(await collectGaps(SYSTEM)).toEqual({ search: 2, ticket: 1, aiHandoff: 1 });
  const first = await gaps();
  expect(first.map((g) => [g.source, g.topic_key, g.count, g.status, g.module_id, g.locale])).toEqual([
    ['ai_handoff', 'код не подтверждения приходит', 1, 'open', null, 'ru'],
    ['search', 'chek chiqmayapti kassada', 1, 'open', moduleId, 'uz'],
    ['search', 'закрыть кассовую смену', 3, 'open', null, 'ru'],
    ['ticket', 'не печатаются полку ценники', 1, 'open', moduleId, 'ru'],
  ]);
  const shift = first[2]!;
  expect(shift.topic).toBe('закрыть кассовую смену');
  expect(shift.examples).toEqual(['закрыть кассовую смену', 'кассовую смену закрыть', 'Как закрыть кассовую смену?']);
  expect(Date.now() - (shift.last_seen_on as Date).getTime()).toBeLessThan(60_000);
  // Повтор задачи: те же строки, тот же счёт.
  expect(await collectGaps(SYSTEM)).toEqual({ search: 2, ticket: 1, aiHandoff: 1 });
  expect((await gaps()).map((g) => [g.source, g.count])).toEqual(first.map((g) => [g.source, g.count]));
  // Новый запрос той же темы: счёт растёт на один, строка та же.
  await logSearch({ ...ZERO, text: 'закрыть смену кассовую' });
  await collectGaps(SYSTEM);
  expect((await gaps())[2]).toMatchObject({ count: 4, topic: 'закрыть смену кассовую' });
  // Задачу запускает только система.
  await expect(collectGaps(f.adminStaff.actor as unknown as SystemActor)).rejects.toMatchObject({ code: 'forbidden' });
});

test('topic carries no personal data and a ticket that grew into an article is not a gap', async () => {
  await resolve(f.tickets.aOrg.ticketId, 'Не приходит код на +998 90 123-45-67, ИНН 301234567, почта ivan@example.com, заказ 4455667');
  await handoff(f.tickets.aOrg.ticketId, f.orgA.orgId);
  // Обращение уже стало источником статьи: темой пробела оно не становится.
  await resolve(f.tickets.bOrg.ticketId, 'Как настроить скидку по карте');
  const grown = (await pools.root.query(`insert into hdk_articles (audience, original_locale) values ('internal', 'ru') returning article_id`)).rows[0].article_id;
  await pools.root.query(`insert into hdk_article_sources (article_id, ticket_id, org_id) values ($1, $2, $3)`, [grown, f.tickets.bOrg.ticketId, f.orgB.orgId]);
  expect(await collectGaps(SYSTEM)).toEqual({ search: 0, ticket: 1, aiHandoff: 1 });
  const all = await gaps();
  expect(all).toHaveLength(2);
  // Идентификатор модуля случайный и может содержать "998": проверяется всё, кроме него.
  const text = JSON.stringify(all, (key, value) => (key === 'module_id' ? undefined : value));
  for (const secret of ['998', '123-45-67', '301234567', 'ivan@example.com', '4455667', f.orgA.orgId, f.orgA.name, f.aUser.userId, f.tickets.aOrg.ticketId]) expect(text, secret).not.toContain(secret);
  expect(all[0]!.topic).toContain('Не приходит код');
  // Колонок организации, пользователя и обращения в таблице нет.
  const columns = (await pools.root.query(`select column_name from information_schema.columns where table_name = 'hdk_gaps'`)).rows.map((r) => r.column_name as string).sort();
  expect(columns).toEqual(['agent_visible', 'article_id', 'count', 'created_by', 'created_on', 'examples', 'gap_id', 'last_seen_on', 'locale', 'modified_by', 'modified_on', 'module_id', 'source', 'status', 'topic', 'topic_key']);
});

test('level 2 reads, level 3 changes the status with an audit row, client and visitor read nothing', async () => {
  await logSearch({ ...ZERO, text: 'печать ценников на полку' });
  await collectGaps(SYSTEM);
  const gapId = (await pools.root.query(`select gap_id from hdk_gaps`)).rows[0].gap_id as string;
  for (const actor of [f.aUser.actor, f.aAdmin.actor, PUBLIC] as Actor[]) {
    expect(await rows(actor, `select 1 from hdk_gaps`), actor.type).toEqual([]);
    expect(await rows(actor, `update hdk_gaps set status = 'closed' returning 1`), actor.type).toEqual([]);
  }
  // Уровень 1: ни строки, ни списка.
  const reader = await member('product', 1);
  expect(await rows(reader.actor, `select 1 from hdk_gaps`)).toEqual([]);
  expect(await gapRights(staffCtx(reader))).toEqual({ read: false, decide: false });
  await expect(listGaps(staffCtx(reader), {})).rejects.toMatchObject({ code: 'forbidden' });
  // Уровень 2 в одном пространстве: читает, состояние не меняет ни точкой входа, ни запросом в базу.
  const author = await member('product', 1, ['help', 'internal']);
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) select space_id, $1, 2 from hdk_spaces where code = 'clients'`, [author.userId]);
  expect(await gapRights(staffCtx(author))).toEqual({ read: true, decide: false });
  expect(await listGaps(staffCtx(author), {})).toMatchObject([{ gapId, topic: 'печать ценников на полку', source: 'search', count: 1, status: 'open', articleNumber: null }]);
  await expect(setGapStatus(staffCtx(author), { gapId, status: 'closed' })).rejects.toMatchObject({ code: 'forbidden' });
  expect(await rows(author.actor, `update hdk_gaps set status = 'closed' where gap_id = $1 returning 1`, [gapId])).toEqual([]);
  await expect(rows(author.actor, `insert into hdk_gaps (topic, topic_key, source, locale, count, last_seen_on) values ('подделка', 'подделка', 'search', 'ru', 1, now())`)).rejects.toMatchObject({ code: '42501' });
  expect(await audit('kb.gap_status_changed')).toEqual([]);
  // Уровень 3: "Не нужно" закрывает и пишет журнал; тему, счёт и источник сотрудник не меняет.
  const reviewer = await member('agent_l1', 3, ['clients']);
  expect(await gapRights(staffCtx(reviewer))).toEqual({ read: true, decide: true });
  await setGapStatus(staffCtx(reviewer), { gapId, status: 'closed' });
  expect((await gaps())[0]).toMatchObject({ status: 'closed' });
  expect(await audit('kb.gap_status_changed')).toEqual([{ actor_id: reviewer.userId, object_id: gapId, diff: { from: 'open', to: 'closed', source: 'search' } }]);
  // Тот же статус повторно: без второй записи журнала.
  await setGapStatus(staffCtx(reviewer), { gapId, status: 'closed' });
  expect(await audit('kb.gap_status_changed')).toHaveLength(1);
  for (const change of [`topic = 'другая тема'`, `count = 99`, `source = 'ticket'`, `topic_key = 'x y'`, `last_seen_on = now()`])
    await expect(rows(reviewer.actor, `update hdk_gaps set ${change} where gap_id = $1`, [gapId]), change).rejects.toMatchObject({ code: '42501' });
  await expect(rows(reviewer.actor, `delete from hdk_gaps where gap_id = $1 returning 1`, [gapId])).resolves.toEqual([]);
  // Закрытая тема остаётся закрытой после новой сборки, счёт обновляется; открыть снова может уровень 3.
  await logSearch({ ...ZERO, text: 'на полку печать ценников' });
  await collectGaps(SYSTEM);
  expect((await gaps())[0]).toMatchObject({ status: 'closed', count: 2 });
  await setGapStatus(staffCtx(reviewer), { gapId, status: 'open' });
  expect((await audit('kb.gap_status_changed')).map((r) => r.diff)).toEqual([{ from: 'open', to: 'closed', source: 'search' }, { from: 'closed', to: 'open', source: 'search' }]);
  // Неверный ввод и неизвестная строка.
  await expect(setGapStatus(staffCtx(reviewer), { gapId, status: 'planned' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(setGapStatus(staffCtx(reviewer), { gapId: '00000000-0000-4000-8000-000000000000', status: 'closed' })).rejects.toMatchObject({ code: 'not_found' });
});

test('list filters by source, module and period and orders by frequency', async () => {
  for (let i = 0; i < 3; i++) await logSearch({ ...ZERO, text: 'возврат товара от клиента' });
  await logSearch({ ...ZERO, text: 'печать ценников на полку' });
  for (const text of ['чек не выходит на кассе', 'на кассе чек не выходит']) await pools.root.query(`insert into hdk_suggest_misses (session_id, locale, module_id, query_text) values (uuidv7(), 'ru', $1, $2)`, [moduleId, text]);
  await resolve(f.tickets.aOrg.ticketId, 'Как закрыть кассовую смену');
  await collectGaps(SYSTEM);
  // Тема, которую последний раз видели 40 суток назад: в период 30 дней не попадает, в 90 попадает.
  await pools.root.query(`alter table hdk_gaps disable trigger user`);
  await pools.root.query(`update hdk_gaps set last_seen_on = now() - interval '40 days' where topic_key = 'печать полку ценников'`);
  await pools.root.query(`alter table hdk_gaps enable trigger user`);
  const ctx = staffCtx(await member('care', 2, ['clients']));
  const topics = async (input: Record<string, unknown>) => (await listGaps(ctx, input)).map((g) => [g.topic, g.count]);
  expect(await topics({})).toEqual([['возврат товара от клиента', 3], ['на кассе чек не выходит', 2], ['Как закрыть кассовую смену', 1]]);
  expect(await topics({ periodDays: 90 })).toHaveLength(4);
  expect(await topics({ periodDays: 7, source: 'ticket' })).toEqual([['Как закрыть кассовую смену', 1]]);
  expect(await topics({ source: 'search', moduleId })).toEqual([['на кассе чек не выходит', 2]]);
  expect(await topics({ moduleId })).toHaveLength(2);
  expect(await topics({ status: 'closed' })).toEqual([]);
  await expect(listGaps(ctx, { periodDays: 5 })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(listGaps(ctx, { source: 'mail' })).rejects.toMatchObject({ code: 'invalid_input' });
  // Строка списка несёт модуль и язык, идентификаторов людей и организаций в ней нет.
  const [top] = await listGaps(ctx, {});
  expect(Object.keys(top!).sort()).toEqual(['articleNumber', 'count', 'examples', 'gapId', 'lastSeenOn', 'locale', 'moduleId', 'source', 'status', 'topic']);
});

test('draft from a gap: a draft by the template, examples as a staff note, status planned', async () => {
  await logSearch({ ...ZERO, text: 'Как закрыть кассовую смену?' });
  await logSearch({ ...ZERO, text: 'закрыть кассовую смену' });
  await collectGaps(SYSTEM);
  const gapId = (await pools.root.query(`select gap_id from hdk_gaps`)).rows[0].gap_id as string;
  // Уровень 2: черновик из пробела не создаёт (состояние меняет уровень 3).
  const author = await member('agent_l1', 2, ['clients']);
  await expect(draftFromGap(staffCtx(author), { gapId, noteLead: 'Запросы без ответа:', doc })).rejects.toMatchObject({ code: 'forbidden' });
  expect((await pools.root.query(`select count(*)::int as n from hdk_articles`)).rows[0].n).toBe(0);
  const reviewer = await member('agent_l1', 3, ['clients']);
  const ctx = staffCtx(reviewer);
  const { number } = await draftFromGap(ctx, { gapId, noteLead: 'Запросы без ответа:', doc });
  const article = (await pools.root.query(`select article_id, audience, status, owner_id, original_locale from hdk_articles where number = $1`, [number])).rows[0];
  expect(article).toMatchObject({ audience: 'clients', status: 'active', owner_id: reviewer.userId, original_locale: 'ru' });
  const version = (await pools.root.query(`select title, state from hdk_article_versions where article_id = $1`, [article.article_id])).rows;
  expect(version).toEqual([{ title: 'закрыть кассовую смену', state: 'draft' }]);
  // Примеры запросов лежат заметкой для сотрудников, в тексте статьи их нет.
  const notes = await listNotes(ctx, { number });
  expect(notes.notes.map((n) => n.body)).toEqual(['Запросы без ответа:\n- закрыть кассовую смену\n- Как закрыть кассовую смену?']);
  expect((await gaps())[0]).toMatchObject({ status: 'planned', article_id: article.article_id });
  expect(await audit('kb.gap_status_changed')).toEqual([{ actor_id: reviewer.userId, object_id: gapId, diff: { from: 'open', to: 'planned', source: 'search', number } }]);
  expect(await listGaps(ctx, { status: 'planned' })).toMatchObject([{ gapId, status: 'planned', articleNumber: number }]);
  // Второй черновик по той же теме не создаётся.
  await expect(draftFromGap(ctx, { gapId, noteLead: 'Запросы без ответа:', doc })).rejects.toMatchObject({ code: 'conflict' });
  expect((await pools.root.query(`select count(*)::int as n from hdk_articles`)).rows[0].n).toBe(1);
  // Запланированная тема остаётся запланированной после новой сборки.
  await collectGaps(SYSTEM);
  expect((await gaps())[0]).toMatchObject({ status: 'planned', article_id: article.article_id, count: 2 });
});

test('SK4 step 5: a search without results appears in the list of gaps; stale open gaps are removed', async () => {
  expect(await logSearch({ ...ZERO, text: 'интеграция с маркетплейсом uzum' })).not.toBeNull();
  await collectGaps(SYSTEM);
  const ctx = staffCtx(await member('care', 2, ['clients']));
  expect(await listGaps(ctx, {})).toMatchObject([{ topic: 'интеграция с маркетплейсом uzum', source: 'search', count: 1, status: 'open' }]);
  // Окно сборки 90 суток: запрос старше окна в счёт не идёт, но строка темы живёт, пока её видели за 13 месяцев.
  expect([GAP_WINDOW_DAYS, GAP_KEEP_MONTHS]).toEqual([90, 13]);
  const later = new Date(Date.now() + 100 * 86_400_000);
  expect(await collectGaps(SYSTEM, later)).toEqual({ search: 0, ticket: 0, aiHandoff: 0 });
  expect(await gaps()).toHaveLength(1);
  const muchLater = new Date();
  muchLater.setMonth(muchLater.getMonth() + 14);
  await collectGaps(SYSTEM, muchLater);
  expect(await gaps()).toEqual([]);
});

test('HDK2 М25: тема считает все пустые поиски окна, а не последние 20 000 строк', async () => {
  // 21 000 одинаковых пустых поисков за 30 суток и 500 другого запроса: счёт равен числу строк темы.
  await pools.root.query(`
    insert into hdk_search_log (query_clean, locale, actor_kind, zone, results_count, created_on)
    select 'печать накладной склад', 'ru', 'public', 'site', 0, now() - (g % 30) * interval '1 day' - interval '1 hour' from generate_series(1, 21000) g`);
  await pools.root.query(`
    insert into hdk_search_log (query_clean, locale, actor_kind, zone, results_count, created_on)
    select 'возврат поставщику', 'ru', 'client', 'portal', 0, now() - interval '2 hours' from generate_series(1, 500) g`);
  await collectGaps(SYSTEM);
  const rows = (await gaps()).filter((g) => g.source === 'search');
  expect(rows.find((g) => g.topic === 'печать накладной склад')?.count).toBe(21000);
  expect(rows.find((g) => g.topic === 'возврат поставщику')?.count).toBe(500);
});
