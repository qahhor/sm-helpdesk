import { beforeEach, expect, test } from 'vitest';
import type { Actor, SystemActor } from '@/db/with-actor';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { solutionEditorState } from '@/modules/hdk/api/editor';
import { publishSolution } from '@/modules/hdk/api/publish';
import { cleanupSearchLog, handleSearchClick, logSearch, logSearchClick, markSearchAnswer, rateSearchAnswer, SEARCH_LOG_KEEP_MONTHS } from '@/modules/hdk/api/search-log';
import { staffCtx, staffWithRole } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { member } from './helpers/kb-flow';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';
import { seedPublicArticle } from './isolation/seed-everything';

// Веха K4, задача 4 (KB-49; ТЗ 18.8, строка 4399; решения 7 и 8 плана K4; решение 0235): журнал поиска по справке.
// Пишет только система: текст после маски данных, язык, вид спрашивающего, зона, число результатов. Пользователя,
// организации, адреса и сессии в строке нет. Читает сотрудник с уровнем 2 хотя бы в одном пространстве; клиент,
// посетитель и сотрудник с уровнем 1 не видят ни одной строки. Выбранная статья отмечается один раз и только та,
// что опубликована для вида спрашивающего.

let f: Fixture;
let moduleId: string;
const SYSTEM: SystemActor = { type: 'system', job: 'test' };
const PUBLIC = { type: 'public' } as const;
const p = (id: string, text: string) => ({ type: 'paragraph' as const, attrs: { id }, content: [{ type: 'text' as const, text }] });
const step = (id: string, text: string) => ({ type: 'step' as const, attrs: { id }, content: [p(`${id}p`, text)] });
const rows = (actor: Actor, query: string, params: unknown[] = []) => asActor(pools.app, actor, (c) => c.query(query, params)).then((r) => r.rows);
const logRow = (logId: string) => pools.root.query(`select * from hdk_search_log where log_id = $1`, [logId]).then((r) => r.rows[0]);
const SEARCH = { locale: 'ru', actorKind: 'client', zone: 'portal', resultsCount: 3 } as const;

beforeEach(async () => {
  f = await seedTwoOrgs();
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ($1, '{"ru": "Заказы"}') returning module_id`, [`sl-${Date.now()}-${Math.random()}`])).rows[0].module_id as string;
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["smartup.uz"]'::jsonb)`);
});

/** Опубликованная статья: для клиентов или внутренняя. */
async function published(audience: 'clients' | 'internal', title: string) {
  const created = await createDraftArticle(staffCtx(f.l1), {
    summary: 'Ответ в одном предложении.',
    locale: 'ru',
    title,
    audience,
    moduleId,
    doc: { version: 1, blocks: [p(`w${audience}01`, 'При сохранении заказа выходит ошибка о нехватке остатка'), step(`s${audience}01`, 'Откройте Склад и проверьте остаток')] },
  });
  const state = await solutionEditorState(staffCtx(f.l1), { number: created.number });
  const l2 = staffCtx(await staffWithRole('agent_l2'));
  expect((await publishSolution(l2, { number: created.number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, confirmFindings: false })).status).toBe('published');
  return created;
}

test('row keeps the masked query and nothing about the person', async () => {
  const logId = await logSearch({ ...SEARCH, text: '  Не приходит код на +998 90 123-45-67, почта ivan@example.com, ИНН 301234567, заказ 4455667  ' });
  expect(logId).toMatch(/^[0-9a-f-]{36}$/);
  const row = await logRow(logId!);
  // Колонок пользователя, организации, адреса и сессии в таблице нет вовсе.
  const columns = (await pools.root.query(`select column_name from information_schema.columns where table_name = 'hdk_search_log' order by 1`)).rows.map((r) => r.column_name as string);
  expect(columns).toEqual(['ai_answered', 'ai_rating', 'clicked_article_id', 'clicked_on', 'created_by', 'created_on', 'locale', 'log_id', 'modified_by', 'modified_on', 'query_clean', 'results_count', 'zone', 'actor_kind'].sort());
  // Автора строки нет: пишет система.
  expect(row).toMatchObject({ locale: 'ru', actor_kind: 'client', zone: 'portal', results_count: 3, created_by: null, modified_by: null, clicked_article_id: null, ai_answered: null, ai_rating: null });
  for (const secret of ['998', '123-45-67', 'ivan@example.com', '301234567', '4455667']) expect(row.query_clean, secret).not.toContain(secret);
  expect(row.query_clean).toContain('Не приходит код');
  expect(row.query_clean).toContain('***');
  // Идентификатор строки случайный (UUID версии 4), а не упорядоченный по времени: по нему не узнать соседние запросы.
  expect(logId![14]).toBe('4');
});

test('one word, a short query and a query of masked data only are not logged', async () => {
  expect(await logSearch({ ...SEARCH, text: 'накладная' })).toBeNull();
  expect(await logSearch({ ...SEARCH, text: 'а б' })).toBeNull();
  expect(await logSearch({ ...SEARCH, text: '   ' })).toBeNull();
  expect(await logSearch({ ...SEARCH, text: '+998 90 123-45-67 301234567' })).toBeNull();
  expect((await pools.root.query(`select count(*)::int as n from hdk_search_log`)).rows[0].n).toBe(0);
  // Число результатов ограничено: отрицательное и огромное приводятся к границам.
  const big = await logSearch({ ...SEARCH, zone: 'site', actorKind: 'public', text: 'как закрыть смену', resultsCount: 5_000_000 });
  expect(await logRow(big!)).toMatchObject({ results_count: 1000, zone: 'site', actor_kind: 'public' });
});

test('client and visitor read nothing, staff reads from level 2, nobody but system writes', async () => {
  const logId = await logSearch({ ...SEARCH, text: 'как закрыть кассовую смену', resultsCount: 0 });
  expect(await rows(f.aUser.actor, `select 1 from hdk_search_log`)).toEqual([]);
  expect(await rows(f.aAdmin.actor, `select 1 from hdk_search_log`)).toEqual([]);
  expect(await rows(PUBLIC, `select 1 from hdk_search_log`)).toEqual([]);
  // Уровень 1 во всех пространствах: ноль строк. Уровень 2 хотя бы в одном: видит.
  const reader = await member('product', 1);
  expect(await rows(reader.actor, `select 1 from hdk_search_log`)).toEqual([]);
  const author = await member('product', 1, ['help', 'internal']);
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) select space_id, $1, 2 from hdk_spaces where code = 'clients'`, [author.userId]);
  expect(await rows(author.actor, `select query_clean from hdk_search_log`)).toEqual([{ query_clean: 'как закрыть кассовую смену' }]);
  // Запись закрыта всем, кроме системы: сотруднику с любым уровнем, клиенту, посетителю.
  const insert = `insert into hdk_search_log (query_clean, locale, actor_kind, zone, results_count) values ('подделка строки', 'ru', 'client', 'portal', 0)`;
  for (const actor of [f.adminStaff.actor, author.actor, f.aUser.actor, PUBLIC] as Actor[]) {
    await expect(rows(actor, insert), actor.type).rejects.toMatchObject({ code: '42501' });
    expect(await rows(actor, `update hdk_search_log set results_count = 9 where log_id = $1 returning 1`, [logId]), actor.type).toEqual([]);
    expect(await rows(actor, `delete from hdk_search_log where log_id = $1 returning 1`, [logId]), actor.type).toEqual([]);
  }
  expect(await logRow(logId!)).toMatchObject({ results_count: 0 });
});

test('clicked article is marked once and only a published one of the asker audience', async () => {
  const clients = await published('clients', 'Заказ не сохраняется: нет остатка');
  const other = await published('clients', 'Как провести возврат товара');
  const internal = await published('internal', 'Регламент разбора возвратов');
  const draft = await createDraftArticle(staffCtx(f.l1), { locale: 'ru', title: 'Черновик без публикации', audience: 'clients', moduleId, doc: { version: 1, blocks: [p('dr00000001', 'Текст')] } });
  const asClient = await logSearch({ ...SEARCH, text: 'заказ не сохраняется' });
  const asVisitor = await logSearch({ ...SEARCH, actorKind: 'public', zone: 'site', text: 'заказ не сохраняется' });
  // Несуществующая, неопубликованная и внутренняя статья не отмечаются; ошибки наружу нет.
  for (const number of [999_999, draft.number, internal.number]) await logSearchClick({ logId: asClient, number });
  expect(await logRow(asClient!)).toMatchObject({ clicked_article_id: null, clicked_on: null });
  // Посетителю клиентская статья не видна: отметки нет.
  await logSearchClick({ logId: asVisitor, number: clients.number });
  expect(await logRow(asVisitor!)).toMatchObject({ clicked_article_id: null });
  // Клиентская статья в строке клиента отмечается; вторая отметка строку не меняет.
  await logSearchClick({ logId: asClient, number: clients.number });
  const marked = await logRow(asClient!);
  expect(marked).toMatchObject({ clicked_article_id: clients.articleId });
  expect(marked.clicked_on).toBeInstanceOf(Date);
  await logSearchClick({ logId: asClient, number: other.number });
  expect(await logRow(asClient!)).toMatchObject({ clicked_article_id: clients.articleId, clicked_on: marked.clicked_on });
  // Публичная статья отмечается и в строке посетителя.
  const open = await seedPublicArticle('Публичная справка: как закрыть смену');
  await logSearchClick({ logId: asVisitor, number: Number(open.number) });
  expect(await logRow(asVisitor!)).toMatchObject({ clicked_article_id: open.articleId });
  // Неизвестная строка журнала и неверный ввод: тихо, без ошибки и без записи.
  await logSearchClick({ logId: '00000000-0000-4000-8000-000000000000', number: clients.number });
  await logSearchClick({ logId: 'не идентификатор', number: clients.number });
  await logSearchClick({ logId: asClient, number: clients.number, userId: f.aUser.userId });
  // Строка старше суток отметку не принимает.
  const old = await logSearch({ ...SEARCH, text: 'старый запрос клиента' });
  await pools.root.query(`alter table hdk_search_log disable trigger user`);
  try {
    await pools.root.query(`update hdk_search_log set created_on = now() - interval '25 hours' where log_id = $1`, [old]);
  } finally {
    await pools.root.query(`alter table hdk_search_log enable trigger user`);
  }
  await logSearchClick({ logId: old, number: clients.number });
  expect(await logRow(old!)).toMatchObject({ clicked_article_id: null });
});

test('click route takes JSON without a session and always answers 204', async () => {
  const clients = await published('clients', 'Заказ не сохраняется: нет остатка');
  const logId = await logSearch({ ...SEARCH, text: 'заказ не сохраняется' });
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    handleSearchClick(new Request('http://localhost/api/kb/search/click', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) }));
  expect((await handleSearchClick(new Request('http://localhost/api/kb/search/click'))).status).toBe(405);
  expect((await post({ logId, number: clients.number }, { 'content-type': 'text/plain' })).status).toBe(415);
  expect((await post('{не json')).status).toBe(400);
  expect((await post({ logId: 'x', number: 1 })).status).toBe(400);
  expect((await post({ logId, number: clients.number, extra: 1 })).status).toBe(400);
  expect((await post('я'.repeat(3000))).status).toBe(413);
  expect(await logRow(logId!)).toMatchObject({ clicked_article_id: null });
  const ok = await post({ logId, number: clients.number });
  expect([ok.status, ok.headers.get('cache-control')]).toEqual([204, 'private, no-store']);
  expect(await logRow(logId!)).toMatchObject({ clicked_article_id: clients.articleId });
  // Неизвестная строка отвечает так же, как известная: по ответу не узнать, есть ли строка и статья.
  expect((await post({ logId: '00000000-0000-4000-8000-000000000000', number: 999_999 })).status).toBe(204);
  // Предел частоты с адреса: 60 отметок в минуту.
  let last = 204;
  for (let i = 0; i < 61 && last === 204; i++) last = (await post({ logId, number: clients.number }, { 'x-forwarded-for': '203.0.113.77' })).status;
  expect(last).toBe(429);
});

test('answer mark and rating are written once by the system, cleanup removes rows older than 13 months', async () => {
  const logId = (await logSearch({ ...SEARCH, text: 'как закрыть кассовую смену' }))!;
  // Оценка без ответа не принимается.
  await rateSearchAnswer({ logId, helpful: true });
  expect(await logRow(logId)).toMatchObject({ ai_answered: null, ai_rating: null });
  await markSearchAnswer({ logId, answered: true });
  await rateSearchAnswer({ logId, helpful: false });
  expect(await logRow(logId)).toMatchObject({ ai_answered: true, ai_rating: false });
  // Вторая оценка и повторная отметка строку не меняют.
  await rateSearchAnswer({ logId, helpful: true });
  await markSearchAnswer({ logId, answered: false });
  expect(await logRow(logId)).toMatchObject({ ai_answered: true, ai_rating: false });
  const unanswered = (await logSearch({ ...SEARCH, text: 'печать ценников на полку' }))!;
  await markSearchAnswer({ logId: unanswered, answered: false });
  await rateSearchAnswer({ logId: unanswered, helpful: true });
  expect(await logRow(unanswered)).toMatchObject({ ai_answered: false, ai_rating: null });
  // Очистка: строки старше 13 месяцев удаляются, свежие остаются.
  expect(SEARCH_LOG_KEEP_MONTHS).toBe(13);
  const now = new Date();
  expect(await cleanupSearchLog(SYSTEM, now)).toBe(0);
  const later = new Date(now);
  later.setMonth(later.getMonth() + 13);
  later.setDate(later.getDate() + 2);
  expect(await cleanupSearchLog(SYSTEM, later)).toBe(2);
  expect((await pools.root.query(`select count(*)::int as n from hdk_search_log`)).rows[0].n).toBe(0);
  await expect(cleanupSearchLog(f.l1.actor as unknown as SystemActor, later)).rejects.toMatchObject({ code: 'forbidden' });
});
