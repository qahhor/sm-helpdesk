import { afterEach, beforeEach, expect, test } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { solutionEditorState } from '@/modules/hdk/api/editor';
import { handleKbSearchRequest } from '@/modules/hdk/api/kb-search-http';
import { publishSolution } from '@/modules/hdk/api/publish';
import { runIndexJob } from '@/modules/hdk/api/search-jobs';
import { setEmbedderForTests } from '@/modules/hdk/embeddings';
import { createStubEmbedder } from '@/modules/hdk/embeddings/stub';
import type { ClientContext } from '@/modules/hdu/api';
import { signEmbedToken } from '@/modules/hdu/core/embed-token';
import { clientCtx, staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';
import { withPublicAudience } from './isolation/seed-everything';
import { article as kbArticle, docWith, readerStaff, section } from './helpers/kb-reader';

// GET /api/kb/search (веха K4, поток А, задача 3; ТЗ 18.11, KB-07, KB-65; решение 14 плана K4; "На что смотреть",
// п. 3). zone=site не читает сессию вовсе и отвечает публичной выдачей, даже если с запросом пришла кука клиента;
// zone=portal требует сессию клиента; zone=widget требует токен виджета. Схема Zod, пределы частоты, ответ без кеша.

const HUB = process.env.HUB_URL as string;
const SECRET = process.env.EMBED_TOKEN_SECRET as string;
const INDEX: SystemActor = { type: 'system', job: 'kb.index' };
let f: Fixture;
let moduleId: string;
let serial = 0;
let pub: { number: number; articleId: string };
let cli: { number: number; articleId: string };
const newId = () => `ksr${String(++serial).padStart(9, '0')}`;
const p = (text: string) => ({ type: 'paragraph' as const, attrs: { id: newId() }, content: [{ type: 'text' as const, text }] });

async function article(title: string, text: string, audience: 'public' | 'clients' | 'internal') {
  const created = await createDraftArticle(staffCtx(f.l1), { summary: 'Ответ коротко.', locale: 'ru', title, audience: audience === 'public' ? 'clients' : audience, type: 'faq', moduleId, doc: { version: 1, blocks: [p(text)] } });
  const state = await solutionEditorState(staffCtx(f.l1), { number: created.number });
  expect((await publishSolution(staffCtx(f.care), { number: created.number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, confirmFindings: false })).status).toBe('published');
  await runIndexJob(INDEX, { articleId: created.articleId });
  if (audience === 'public') await withPublicAudience(`update hdk_articles set audience = 'public' where article_id = $1`, [created.articleId]);
  return created;
}

beforeEach(async () => {
  f = await seedTwoOrgs();
  setJobQueueForTests(new MemoryJobQueue());
  setEmbedderForTests(createStubEmbedder());
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('ksr-${Date.now()}-${Math.random()}', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`delete from hdk_search_documents`);
  await pools.root.query(`delete from hdc_rate_limits`);
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["smartup.uz"]')`);
  await pools.root.query(`update hdu_servers set context_key_mode = 'jwks', context_jwks_url = 'https://keys.smartup.example/jwks' where server_id = $1`, [f.server.serverId]);
  pub = await article('Печать накладной', 'Выберите формат A4 при печати накладной.', 'public');
  cli = await article('Накладная в кабинете', 'Берилловый порядок: накладная печатается из карточки заказа.', 'clients');
  await article('Накладная у второй линии', 'Циркониевый обход: накладную перепечатывает вторая линия.', 'internal');
});
afterEach(() => {
  setJobQueueForTests(null);
  setEmbedderForTests(null);
});

/** Сессию маршрут читать не должен: любое обращение к ней в зоне site роняет тест. */
const noSession = { currentClient: async (): Promise<ClientContext | null> => Promise.reject(new Error('зона site прочитала сессию')) };
const get = (query: Record<string, string>, headers: Record<string, string> = {}, deps: Parameters<typeof handleKbSearchRequest>[1] = noSession) =>
  handleKbSearchRequest(new Request(`${HUB}/api/kb/search?${new URLSearchParams(query)}`, { headers: { 'x-forwarded-for': '203.0.113.7', ...headers } }), deps);
const numbersOf = async (response: Response) => ((await response.json()) as { articles: { number: number }[] }).articles.map((a) => a.number).sort((a, b) => a - b);

test('zone=site с кукой клиента получает публичную выдачу: сессия не читается, клиентской статьи нет', async () => {
  // За кукой стоит настоящий вошедший клиент: если бы маршрут спросил сессию, он получил бы его и клиентскую выдачу.
  const signedIn = await clientCtx(f.aUser);
  let sessionReads = 0;
  const withSession = { currentClient: async () => (sessionReads++, signedIn) };
  const response = await get({ q: 'накладная', locale: 'ru', zone: 'site' }, { cookie: 'better-auth.session_token=client-session-token; hub_org=1' }, withSession);
  expect(sessionReads).toBe(0);
  expect(await numbersOf(await get({ q: 'накладн', locale: 'ru', zone: 'site' }, { cookie: 'better-auth.session_token=x' }, withSession))).toEqual([pub.number]);
  expect(await (await get({ q: 'накладн', locale: 'ru', zone: 'site', mode: 'suggest' }, { cookie: 'better-auth.session_token=x' }, withSession)).json()).toEqual({ items: [{ number: pub.number, slug: expect.any(String), title: 'Печать накладной' }] });
  expect(sessionReads).toBe(0);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(response.headers.get('set-cookie')).toBeNull();
  const body = (await response.json()) as { articles: Record<string, unknown>[]; mode: string };
  expect(body.articles).toEqual([{ number: pub.number, slug: expect.any(String), title: 'Печать накладной', summary: 'Ответ коротко.', locale: 'ru', type: 'faq', section: null, updatedOn: expect.any(String) }]);
  // Уникальные слова закрытых статей публичной зоне ничего не дают.
  for (const q of ['берилловый порядок', 'циркониевый обход', 'Накладная в кабинете']) expect(await numbersOf(await get({ q, locale: 'ru', zone: 'site' }, { cookie: 'better-auth.session_token=x' })), q).not.toContain(cli.number);
  // Токен виджета зоне site тоже ничего не добавляет.
  const token = await signEmbedToken({ userId: f.aUser.userId, orgId: f.orgA.orgId, serverId: f.server.serverId, platform: 'web' }, { secret: SECRET, issuer: HUB });
  expect(await numbersOf(await get({ q: 'накладная', locale: 'ru', zone: 'site' }, { authorization: `Bearer ${token}` }))).toEqual([pub.number]);
  // Подсказки зоны site: только заголовки статей для всех.
  const suggest = await get({ q: 'накладн', locale: 'ru', zone: 'site', mode: 'suggest' }, { cookie: 'better-auth.session_token=x' });
  expect(await suggest.json()).toEqual({ items: [{ number: pub.number, slug: expect.any(String), title: 'Печать накладной' }] });
  expect(suggest.headers.get('cache-control')).toBe('private, no-store');
});

test('zone=portal: без сессии 401, с сессией клиента его аудитории, с заголовком Authorization отказ', async () => {
  expect((await get({ q: 'накладная', locale: 'ru', zone: 'portal' }, {}, { currentClient: async () => null })).status).toBe(401);
  const client = await clientCtx(f.aUser);
  const response = await get({ q: 'накладная', locale: 'ru', zone: 'portal' }, {}, { currentClient: async () => client });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await numbersOf(response)).toEqual([pub.number, cli.number].sort((a, b) => a - b));
  expect((await get({ q: 'накладная', locale: 'ru', zone: 'portal' }, { authorization: 'Bearer x' }, { currentClient: async () => client })).status).toBe(403);
  const suggest = await get({ q: 'накладн', locale: 'ru', zone: 'portal', mode: 'suggest' }, {}, { currentClient: async () => client });
  expect(((await suggest.json()) as { items: { number: number }[] }).items.map((i) => i.number).sort((a, b) => a - b)).toEqual([pub.number, cli.number].sort((a, b) => a - b));
});

test('zone=widget: без токена 401, с токеном виджета аудитории клиента; сессия портала не читается', async () => {
  const denied = await get({ q: 'накладная', locale: 'ru', zone: 'widget' }, { cookie: 'better-auth.session_token=x' });
  expect(denied.status).toBe(401);
  const token = await signEmbedToken({ userId: f.aUser.userId, orgId: f.orgA.orgId, serverId: f.server.serverId, platform: 'web' }, { secret: SECRET, issuer: HUB });
  const response = await get({ q: 'накладная', locale: 'ru', zone: 'widget' }, { authorization: `Bearer ${token}` });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(await numbersOf(response)).toEqual([pub.number, cli.number].sort((a, b) => a - b));
});

test('предел частоты: поиск 30 в минуту, подсказки 60 в минуту, счёт по адресу посетителя и по пользователю', async () => {
  for (let i = 0; i < 30; i++) expect((await get({ q: 'накладная', locale: 'ru', zone: 'site' })).status, `поиск ${i + 1}`).toBe(200);
  const limited = await get({ q: 'накладная', locale: 'ru', zone: 'site' });
  expect(limited.status).toBe(429);
  expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
  expect(limited.headers.get('cache-control')).toContain('no-store');
  // Другой адрес и подсказки с того же адреса считаются отдельно.
  expect((await get({ q: 'накладная', locale: 'ru', zone: 'site' }, { 'x-forwarded-for': '203.0.113.8' })).status).toBe(200);
  for (let i = 0; i < 60; i++) expect((await get({ q: 'накл', locale: 'ru', zone: 'site', mode: 'suggest' })).status, `подсказка ${i + 1}`).toBe(200);
  expect((await get({ q: 'накл', locale: 'ru', zone: 'site', mode: 'suggest' })).status).toBe(429);
  // Клиент в кабинете: свой счётчик по пользователю, адрес общий с посетителем значения не имеет.
  const client = await clientCtx(f.aUser);
  const other = await clientCtx(f.bUser);
  for (let i = 0; i < 30; i++) expect((await get({ q: 'накладная', locale: 'ru', zone: 'portal' }, {}, { currentClient: async () => client })).status).toBe(200);
  expect((await get({ q: 'накладная', locale: 'ru', zone: 'portal' }, {}, { currentClient: async () => client })).status).toBe(429);
  expect((await get({ q: 'накладная', locale: 'ru', zone: 'portal' }, {}, { currentClient: async () => other })).status).toBe(200);
  // Слишком короткий запрос предел не расходует и ничего не ищет.
  await pools.root.query(`delete from hdc_rate_limits`);
  expect(await (await get({ q: ' н ', locale: 'ru', zone: 'site' })).json()).toEqual({ articles: [], mode: 'words', logId: null });
  expect((await pools.root.query(`select 1 from hdc_rate_limits`)).rowCount).toBe(0);
});

test('отказ схемы: нет запроса, языка или зоны, неизвестная зона, режим, лишний параметр, слишком длинный запрос', async () => {
  const bad: Record<string, string>[] = [
    { locale: 'ru', zone: 'site' },
    { q: 'накладная', zone: 'site' },
    { q: 'накладная', locale: 'ru' },
    { q: 'накладная', locale: 'de', zone: 'site' },
    { q: 'накладная', locale: 'ru', zone: 'agent' },
    { q: 'накладная', locale: 'ru', zone: 'site', mode: 'answer' },
    { q: 'накладная', locale: 'ru', zone: 'site', includeUnlisted: 'true' },
    { q: 'накладная', locale: 'ru', zone: 'site', orgId: f.orgA.orgId },
    { q: 'н'.repeat(201), locale: 'ru', zone: 'site' },
  ];
  for (const query of bad) {
    const response = await get(query);
    expect(response.status, JSON.stringify(query)).toBe(400);
    expect(((await response.json()) as { code: string }).code).toBe('invalid_input');
    expect(response.headers.get('cache-control')).toContain('no-store');
  }
  // Повтор параметра не выбирает "удобное" значение: отказ.
  const twice = await handleKbSearchRequest(new Request(`${HUB}/api/kb/search?q=a&q=накладная&locale=ru&zone=site`), noSession);
  expect(twice.status).toBe(400);
  // Отказ схемы предел не расходует.
  expect((await pools.root.query(`select 1 from hdc_rate_limits`)).rowCount).toBe(0);
});

// Журнал поиска (веха K4, задача 4; KB-49; решения 7 и 8 плана K4; решение 0235): маршрут после выдачи пишет строку
// журнала и отдаёт её идентификатор, чтобы страница отметила выбранную статью. Подсказки при вводе не журналируются.
test('журнал поиска: строка после выдачи, logId в ответе; подсказки и короткий запрос не пишутся', async () => {
  const logRows = () => pools.root.query(`select log_id, query_clean, locale, actor_kind, zone, results_count from hdk_search_log order by created_on, log_id`).then((r) => r.rows);
  await pools.root.query(`delete from hdk_search_log`);
  const site = await get({ q: 'печать накладной', locale: 'ru', zone: 'site' }, { cookie: 'better-auth.session_token=x' });
  const siteBody = (await site.json()) as { articles: { number: number }[]; logId: string | null };
  expect(siteBody.articles.map((a) => a.number)).toEqual([pub.number]);
  expect(siteBody.logId).toEqual(expect.any(String));
  expect(await logRows()).toEqual([{ log_id: siteBody.logId, query_clean: 'печать накладной', locale: 'ru', actor_kind: 'public', zone: 'site', results_count: 1 }]);

  const client = await clientCtx(f.aUser);
  const portal = (await (await get({ q: 'печать накладной', locale: 'ru', zone: 'portal' }, {}, { currentClient: async () => client })).json()) as { articles: unknown[]; logId: string | null };
  const token = await signEmbedToken({ userId: f.aUser.userId, orgId: f.orgA.orgId, serverId: f.server.serverId, platform: 'web' }, { secret: SECRET, issuer: HUB });
  const widget = (await (await get({ q: 'склад без ответа', locale: 'ru', zone: 'widget' }, { authorization: `Bearer ${token}` })).json()) as { articles: unknown[]; logId: string | null };
  expect(widget.articles).toEqual([]);
  const rows = await logRows();
  expect(rows.slice(1)).toEqual([
    { log_id: portal.logId, query_clean: 'печать накладной', locale: 'ru', actor_kind: 'client', zone: 'portal', results_count: portal.articles.length },
    { log_id: widget.logId, query_clean: 'склад без ответа', locale: 'ru', actor_kind: 'client', zone: 'widget', results_count: 0 },
  ]);

  // Подсказки при вводе, запрос из одного слова и слишком короткий запрос строки не дают.
  expect(await (await get({ q: 'печать накл', locale: 'ru', zone: 'site', mode: 'suggest' })).json()).not.toHaveProperty('logId');
  expect(((await (await get({ q: 'накладная', locale: 'ru', zone: 'site' })).json()) as { logId: string | null }).logId).toBeNull();
  expect(((await (await get({ q: ' н ', locale: 'ru', zone: 'site' })).json()) as { logId: string | null }).logId).toBeNull();
  expect(await logRows()).toHaveLength(3);
});

test('a result row carries the section name and the update date of the copy the reader sees (layout 18.9)', async () => {
  // Задача координатора прохода исправлений K3 и K4: раздел и дата обновления в строке выдачи, как в макете ТЗ 18.9.
  // Поля берутся из hdk_published и названий раздела под RLS спрашивающего.
  const staff = await readerStaff();
  const shelf = await section(staff, 'help', { ru: 'Склад и остатки', uz: 'Ombor' });
  const placed = await kbArticle(staff, { title: 'Списание остатков со склада', sectionId: shelf.sectionId, doc: docWith({ text: 'Остатки списываются актом списания' }) });
  await runIndexJob(INDEX, { articleId: placed.articleId });
  const response = await get({ q: 'списание остатков', locale: 'ru', zone: 'site' });
  const body = (await response.json()) as { articles: { number: number; section: string | null; updatedOn: string }[] };
  const row = body.articles.find((a) => a.number === placed.number);
  expect(row).toMatchObject({ section: 'Склад и остатки' });
  const published = (await pools.root.query(`select published_on from hdk_published where article_id = $1 and locale = 'ru'`, [placed.articleId])).rows[0].published_on as Date;
  expect(row!.updatedOn).toBe(published.toISOString());
  // Статья без раздела: поле пусто.
  expect(((await (await get({ q: 'накладная', locale: 'ru', zone: 'site' })).json()) as { articles: { section: string | null }[] }).articles[0]!.section).toBeNull();
});

// Будет ли ответ AI (решение 0470): выдача сразу говорит странице, спрашивать ли модель. Выключенный ответ
// (kb.answer_enabled) или организация без AI-обработки: answer false, и строка журнала сразу "без ответа AI", как раньше
// после отказа POST /api/kb/answer. Пустая выдача поля не меняет: ответа без статей не бывает.
test('answer flag: off by the setting or by the organization, on otherwise; the log row says "not answered" at once', async () => {
  await pools.root.query(`delete from hdk_search_log`);
  await pools.root.query(`delete from hdc_settings where code = 'kb.answer_enabled'`);
  const aiAnswered = async (logId: string | null) => (await pools.root.query(`select ai_answered from hdk_search_log where log_id = $1`, [logId])).rows[0]?.ai_answered as boolean | null;
  const off = (await (await get({ q: 'печать накладной', locale: 'ru', zone: 'site' })).json()) as { answer: boolean; logId: string | null };
  expect(off.answer).toBe(false);
  expect(await aiAnswered(off.logId)).toBe(false);

  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.answer_enabled', 'true'::jsonb)`);
  const on = (await (await get({ q: 'печать накладной', locale: 'ru', zone: 'site' })).json()) as { answer: boolean; logId: string | null };
  expect(on.answer).toBe(true);
  expect(await aiAnswered(on.logId)).toBeNull();

  const client = await clientCtx(f.aUser);
  const portal = () => get({ q: 'печать накладной', locale: 'ru', zone: 'portal' }, {}, { currentClient: async () => client }).then((r) => r.json() as Promise<{ answer: boolean }>);
  expect((await portal()).answer).toBe(true);
  await pools.root.query(`update hdu_organizations set is_ai_enabled = false where org_id = $1`, [f.orgA.orgId]);
  expect((await portal()).answer).toBe(false);
});

// Решение 0470: страница поиска открытой справки рисует выдачу на сервере (publicSearchForPage) тем же путём, что
// маршрут: те же строки выдачи, строка журнала, поле answer и предел частоты по адресу посетителя. Сессия не читается.
test('server-drawn search page: same cards, log row and answer flag as the route; rate limit and bad input give nothing', async () => {
  const { publicSearchForPage } = await import('@/modules/hdk/api/public');
  await pools.root.query(`delete from hdk_search_log`);
  await pools.root.query(`delete from hdc_settings where code = 'kb.answer_enabled'`);
  const headers = new Headers({ 'x-forwarded-for': '203.0.113.9' });
  const page = await publicSearchForPage({ q: 'печать накладной', locale: 'ru' }, headers);
  const route = (await (await get({ q: 'печать накладной', locale: 'ru', zone: 'site' })).json()) as { articles: unknown[]; answer: boolean };
  expect(page?.articles).toEqual(route.articles);
  expect(page?.answer).toBe(false);
  expect(page?.logId).toEqual(expect.any(String));
  expect((await pools.root.query(`select zone, actor_kind, ai_answered from hdk_search_log where log_id = $1`, [page?.logId])).rows).toEqual([{ zone: 'site', actor_kind: 'public', ai_answered: false }]);
  // Короткий и неверный запрос: выдачи с сервера нет, страница поступает как раньше.
  expect(await publicSearchForPage({ q: ' н ', locale: 'ru' }, headers)).toBeNull();
  expect(await publicSearchForPage({ q: 'печать накладной', locale: 'ru', site: 'BAD SITE' }, headers)).toBeNull();
  expect(await publicSearchForPage({ q: 'x'.repeat(5000), locale: 'ru' }, headers)).toBeNull();
  // Предел частоты общий с маршрутом: сверх него сервер выдачу не рисует.
  for (let i = 0; i < 40; i += 1) await publicSearchForPage({ q: 'печать накладной', locale: 'ru' }, headers);
  expect(await publicSearchForPage({ q: 'печать накладной', locale: 'ru' }, headers)).toBeNull();
});
