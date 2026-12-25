import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { type SystemActor, withActor } from '@/db/with-actor';
import { setLogSinkForTests } from '@/lib/log';
import { rateKey } from '@/modules/hdc/api';
import { RATE_RULES } from '../helpers/rate-rules';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { recordSolutionFeedback } from '@/modules/hdk/api/client';
import { solutionEditorState } from '@/modules/hdk/api/editor';
import { archiveSolution, publishSolution } from '@/modules/hdk/api/publish';
import { runIndexJob } from '@/modules/hdk/api/search-jobs';
import { recordSuggestNotHelped, recordSuggestTicket, relatedSolutions, searchSolutions, suggestForClient, suggestForWidget } from '@/modules/hdk/api/suggest';
import { hybridSearchTx } from '@/modules/hdk/core/search';
import { type EmbeddingProvider, EmbeddingUnavailableError, setEmbedderForTests } from '@/modules/hdk/embeddings';
import { createStubEmbedder } from '@/modules/hdk/embeddings/stub';
import { clientCtx, ensureOrg, staffCtx, staffWithRole } from './helpers/auth';
import { captureQueries } from './helpers/bulk';
import { asActor, pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';
import { expectWithin } from './helpers/timing';
import { countTx } from './helpers/tx';

// Гибридный поиск, подсказка и исходы (план M5, задача 10; ТЗ 11.6, FR-SOL-08..14, FR-AG-05; решения 5, 8, 12, 13, 17).
// "На что смотреть при проверке", пункт 5: подсказка не находит текст чужого и своего обращения, исходы и организации
// сигнатур клиенту недоступны, число организаций без названий и только от трёх, запрос подсказки не трогает обращения
// (время ответа от них не зависит). Пункт 6: отказ сервиса векторов не ломает подсказку. Клиент никогда не получает
// внутреннее, архивное решение и черновик.

const SYSTEM: SystemActor = { type: 'system', job: 'kb.index' };
let f: Fixture;
let moduleId: string;
let serial = 0;
const newId = () => `sug${String(++serial).padStart(9, '0')}`;
const p = (text: string) => ({ type: 'paragraph' as const, attrs: { id: newId() }, content: [{ type: 'text' as const, text }] });
const step = (text: string) => ({ type: 'step' as const, attrs: { id: newId() }, content: [p(text)] });
const doc = (what: string, todo: string) => ({ version: 1 as const, blocks: [p(what), step(todo)] });

beforeEach(async () => {
  f = await seedTwoOrgs();
  setJobQueueForTests(new MemoryJobQueue());
  setEmbedderForTests(createStubEmbedder());
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('sug-${Date.now()}-${Math.random()}', '{"ru": "Заказы"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`delete from hdk_search_documents`);
  await pools.root.query(`delete from hdc_rate_limits where code like 'kb-%'`);
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["smartup.uz"]')`);
});
afterEach(() => {
  setJobQueueForTests(null);
  setEmbedderForTests(null);
  setLogSinkForTests(null);
});

async function solution(title: string, what: string, todo: string, opts: { audience?: 'clients' | 'internal'; publish?: boolean; index?: boolean } = {}) {
  const created = await createDraftArticle(staffCtx(f.l1), { summary: 'Ответ в одном предложении.', locale: 'ru', title, audience: opts.audience ?? 'clients', moduleId, doc: doc(what, todo) });
  const l2 = staffCtx(await staffWithRole('agent_l2'));
  if (opts.publish !== false) {
    const state = await solutionEditorState(staffCtx(f.l1), { number: created.number });
    const outcome = await publishSolution(l2, { number: created.number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, confirmFindings: false });
    expect(outcome.status).toBe('published');
    if (opts.index !== false) await runIndexJob(SYSTEM, { articleId: created.articleId });
  }
  return { ...created, l2 };
}

const ORDER_STOCK = () => solution('Заказ не сохраняется: нет остатка на складе', 'При сохранении заказа выходит ошибка о нехватке остатка на складе', 'Откройте Склад и проверьте остаток товара');
const ask = async (text: string, sessionId: string = randomUUID(), member = f.aUser) => suggestForClient(await clientCtx(member), { text, sessionId, locale: 'ru' });

test('первый показ удаляет промах этой сессии после записи события, остальные промахи остаются', async () => {
  const id = randomUUID();
  const other = randomUUID();
  await ask('как сохранить заказ', id);
  await ask('как сохранить заказ', other);
  const remaining = async () => (await pools.root.query('select session_id from hdk_suggest_misses where session_id = any($1::uuid[])', [[id, other]])).rows;
  expect(await remaining()).toHaveLength(2);
  await ORDER_STOCK();
  const { queries } = await captureQueries(() => ask('при сохранении заказа ошибка: нет остатка на складе', id));
  expect(await remaining()).toEqual([{ session_id: other }]);
  const shown = queries.findIndex(q => /insert into hdk_deflection_events/.test(q.text));
  expect(shown).toBeGreaterThanOrEqual(0);
  expect(queries.findIndex(q => /delete from "?hdk_suggest_misses/.test(q.text))).toBeGreaterThan(shown);
});

test('клиент находит опубликованное решение по словам описания, с номером и адресом', async () => {
  const s = await ORDER_STOCK();
  await solution('Как поменять пароль', 'Пароль входа нужно сменить', 'Откройте профиль');
  const result = await ask('при сохранении заказа ошибка: нет остатка на складе');
  expect(result.limited).toBe(false);
  expect(result.items).toEqual([{ number: s.number, slug: 'zakaz-ne-sokhranyaetsya-net-ostatka-na-sklade', title: 'Заказ не сохраняется: нет остатка на складе', exact: false, orgCount: null }]);
  // Короткий запрос не ищется и предел не расходует.
  expect((await ask('за')).items).toEqual([]);
  // Одно слово не описание проблемы: подсказка не показывается (FR-SOL-09).
  expect((await ask('склад')).items).toEqual([]);
});

test('триграммы сохраняют разные решения с одинаковым заголовком, регистр, права и порядок равных совпадений', async () => {
  const body = 'Проверьте настройки документа';
  const title = 'Печать накладной';
  const first = await solution(title, body, body);
  const hidden = await solution(title, body, body, { audience: 'internal' });
  const second = await solution(title.toUpperCase(), body, body);
  const third = await solution(title, body, body);
  const { actor } = await clientCtx(f.aUser);
  const query = (text: string) => withActor(actor, tx => hybridSearchTx(tx, {
    text, locales: ['ru'], audiences: ['clients', 'internal'], vector: null,
  }));
  const hits = await query(title.toLowerCase());
  expect(hits.toSorted((a, b) => b.rrf - a.rrf).map(h => h.articleId)).toEqual([first.articleId, second.articleId, third.articleId]);
  expect(hits.every(h => h.lists === 2 && h.allWords)).toBe(true);
  expect(hits.some(h => h.articleId === hidden.articleId)).toBe(false);
  // Совпадение по одному слову остаётся ниже порога триграмм.
  const partial = await query('Печать совершенно другого документа');
  expect(partial).toHaveLength(3);
  expect(partial.every(h => h.lists < 2 && !h.allWords)).toBe(true);
});

test('сохранённые триграммы следуют за заголовком и не меняют совпадения на трёх языках', async () => {
  const { articleId } = await ORDER_STOCK();
  for (const [locale, title, shorter] of [
    ['ru', 'Печать печать накладной', 'печать'],
    ['uz', 'Ўзгартириш бўлими', 'o‘zgartirish'],
    ['en', 'Invoice printing', 'invoice'],
  ] as const) {
    await pools.root.query(`update hdk_search_documents set title=$1, locale=$2 where ref_id=$3`, [title, locale, articleId]);
    const { rows } = await asActor(pools.app, f.aUser.actor, client => client.query(
      `select title_mask = app.hdk_trgm_mask(title_key) as same,
              title_trigrams = cardinality(show_trgm(title_key)) as counted
         from hdk_search_documents where ref_id=$1 and part=0`, [articleId]));
    expect(rows).toEqual([{ same: true, counted: true }]);
    for (const text of [shorter, title, title + ' 123']) {
      const hits = await withActor(f.aUser.actor, tx => hybridSearchTx(tx, {
        text, locales: [locale], audiences: ['clients'], vector: null,
      }));
      expect(hits.map(hit => hit.articleId)).toEqual([articleId]);
      // Одно слово из заголовка участвует и в полнотекстовом, и в триграммном списке.
      if (text === shorter) expect(hits[0]!.lists).toBe(2);
    }
  }
});

test('при сходстве ровно 0,5 триграммы сохраняют решение без совпадения слов', async () => {
  const { articleId } = await ORDER_STOCK();
  await pools.root.query(`update hdk_search_documents set title='abx', locale='en' where ref_id=$1`, [articleId]);
  const { rows } = await asActor(pools.app, f.aUser.actor, client => client.query(
    `select word_similarity('abc', title_key) as score, tsv @@ plainto_tsquery('english', 'abc') as full_text
       from hdk_search_documents where ref_id=$1 and part=0`, [articleId]));
  expect(rows).toEqual([{ score: 0.5, full_text: false }]);
  const hits = await withActor(f.aUser.actor, tx => hybridSearchTx(tx, {
    text: 'abc', locales: ['en'], audiences: ['clients'], vector: null,
  }));
  expect(hits).toMatchObject([{ articleId, lists: 1, distance: null }]);
});

test('клиенту никогда не попадают внутреннее, архивное решение и черновик, даже по точным словам', async () => {
  await solution('Сброс очереди обмена с кассой', 'Очередь обмена с кассой зависла', 'Перезапустите службу обмена кассы', { audience: 'internal' });
  const archived = await solution('Печать накладной обрезана справа', 'Накладная печатается обрезанной справа', 'Выберите формат бумаги A4');
  await archiveSolution(archived.l2, { number: archived.number });
  await solution('Отчёт по продажам пустой за месяц', 'Отчёт по продажам пустой за выбранный месяц', 'Проверьте период отчёта', { publish: false });
  expect((await ask('очередь обмена с кассой зависла')).items).toEqual([]);
  expect((await ask('накладная печатается обрезанной справа')).items).toEqual([]);
  expect((await ask('отчёт по продажам пустой за месяц')).items).toEqual([]);
  // Сотрудник внутреннее решение находит (FR-AG-05), архивное и черновик нет.
  const staff = await searchSolutions(f.l1.actor, { text: 'очередь обмена с кассой зависла', signature: null, moduleId: null, locale: 'ru', audiences: ['internal', 'clients'] });
  expect(staff.items.map((i) => i.title)).toEqual(['Сброс очереди обмена с кассой']);
  expect((await searchSolutions(f.l1.actor, { text: 'накладная печатается обрезанной справа', signature: null, moduleId: null, locale: 'ru', audiences: ['internal', 'clients'] })).items).toEqual([]);
});

test('пункт 5: текст своего и чужого обращения подсказка не находит, запрос подсказки не читает обращения', async () => {
  await ORDER_STOCK();
  const words = 'Квазиморфный шпиндель Зюзякина не вращается';
  await pools.root.query(`update hdt_tickets set title = $2, description = $2 where ticket_id = any($1::uuid[])`, [[f.tickets.aOrg.ticketId, f.tickets.bOrg.ticketId], words]);
  const ctx = await clientCtx(f.aUser);
  const { result, queries } = await captureQueries(() => suggestForClient(ctx, { text: words, sessionId: randomUUID(), locale: 'ru' }));
  expect(result.items).toEqual([]);
  expect(queries.some((q) => /hdt_tickets|hdt_ticket_messages/.test(q.text))).toBe(false);
  // Клиент не читает исходы подсказки, сигнатуры и организации сигнатур.
  for (const table of ['hdk_deflection_events', 'hdk_signature_orgs', 'hdk_error_signatures'])
    expect(await asActor(pools.app, ctx.actor, async (c) => (await c.query(`select 1 from ${table}`)).rowCount), table).toBe(0);
});

test('сигнатура: пустая таблица не мешает; точное совпадение первым; число организаций только от трёх и без названий', async () => {
  const s = await ORDER_STOCK();
  const sig = 'a'.repeat(31) + 'b';
  const none = await searchSolutions((await clientCtx(f.aUser)).actor, { text: 'совсем другое описание проблемы', signature: sig, moduleId: null, locale: 'ru', audiences: ['clients'] });
  expect(none.items).toEqual([]);
  await pools.root.query(`delete from hdk_error_signatures where signature = $1`, [sig]);
  await pools.root.query(`insert into hdk_error_signatures (signature, article_id, sample_code) values ($1, $2, 'ORA-20001')`, [sig, s.articleId]);
  const search = async (member: { userId: string }) =>
    (await searchSolutions((await clientCtx(member)).actor, { text: 'совсем другое описание проблемы', signature: sig, moduleId: null, locale: 'ru', audiences: ['clients'] })).items;
  const first = await search(f.aUser);
  expect(first.map((i) => [i.number, i.exact, i.orgCount])).toEqual([[s.number, true, null]]);
  expect(await search(f.bUser)).toMatchObject([{ exact: true, orgCount: null }]);
  // Третья организация: число показывается, названий в ответе нет.
  const third = await ensureOrg(`Третья организация ${Date.now()}`);
  await pools.root.query(`insert into hdk_signature_orgs (signature_id, org_id) select signature_id, $2 from hdk_error_signatures where signature = $1`, [sig, third]);
  // Строка вставлена мимо подсказки: число пересчитывается только при новой организации (HDK1 М7), поэтому ставим его.
  await pools.root.query(`update hdk_error_signatures set org_count = 3 where signature = $1`, [sig]);
  const shown = await search(f.aUser);
  expect(shown).toMatchObject([{ exact: true, orgCount: 3 }]);
  for (const name of ['Третья организация', f.orgA.name, f.orgB.name]) expect(JSON.stringify(shown)).not.toContain(name);
  // HDK1 М7 (решение 0513): повторный запрос той же организации не пишет строку сигнатуры (нет горячей строки в аварию).
  const stamp = async () => (await pools.root.query(`select modified_on::text as m, org_count from hdk_error_signatures where signature = $1`, [sig])).rows[0];
  const before = await stamp();
  await search(f.aUser);
  expect(await stamp()).toEqual(before);
  // Решение стало внутренним: точного совпадения у клиента больше нет.
  await pools.root.query(`update hdk_articles set audience = 'internal' where article_id = $1`, [s.articleId]);
  expect(await search(f.aUser)).toEqual([]);
});

test('пункт 6: сервис векторов не отвечает или медлит, подсказка находит по словам и пишет событие', async () => {
  const s = await ORDER_STOCK();
  const events: [string, string, Record<string, unknown>][] = [];
  setLogSinkForTests((level, event, fields) => events.push([level, event, fields ?? {}]));
  const down: EmbeddingProvider = { name: 'tei', dimensions: 1024, embed: async () => Promise.reject(new EmbeddingUnavailableError('unreachable')) };
  setEmbedderForTests(down);
  const text = 'при сохранении заказа ошибка: нет остатка на складе';
  expect((await ask(text)).items.map((i) => i.number)).toEqual([s.number]);
  const words = await searchSolutions((await clientCtx(f.aUser)).actor, { text, signature: null, moduleId: null, locale: 'ru', audiences: ['clients'] });
  expect(words.mode).toBe('words');
  expect(events.filter((e) => e[1] === 'kb.suggest_embedder_unavailable')[0]).toMatchObject(['warn', 'kb.suggest_embedder_unavailable', { reason: 'unreachable' }]);
  expect(JSON.stringify(events)).not.toContain('остатка');
  // Медленный сервис: ожидание обрывается через 150 мс.
  let askedTimeoutMs: number | null = null;
  const slow: EmbeddingProvider = {
    name: 'tei',
    dimensions: 1024,
    embed: (_texts, opts) => {
      // Сколько подсказка готова ждать вектор: это проверяется числом, а не стенными часами (проверка качества, Q10).
      askedTimeoutMs = opts?.timeoutMs ?? null;
      return new Promise((_resolve, reject) => setTimeout(() => reject(new EmbeddingUnavailableError('timeout')), Math.min(opts?.timeoutMs ?? 10_000, 5000)));
    },
  };
  setEmbedderForTests(slow);
  const started = performance.now();
  expect((await ask(text)).items.map((i) => i.number)).toEqual([s.number]);
  expect(askedTimeoutMs).not.toBeNull();
  expect(askedTimeoutMs!).toBeLessThanOrEqual(1000);
  expectWithin(performance.now() - started, 1500, 'подсказка с медленным расчётом вектора');
});

test.each([['портал', suggestForClient], ['виджет', suggestForWidget]] as const)('%s: обе квоты подсказки расходуются по порядку в одной транзакции', async (_, suggest) => {
  const ctx = await clientCtx(f.aUser);
  const user = rateKey('kb-suggest:user', ctx.actor.userId);
  const org = rateKey('kb-suggest:org', ctx.actor.orgId);
  const input = { text: 'нет остатка на складе', sessionId: randomUUID(), locale: 'ru' };
  const hits = async (key: string) => (await pools.root.query(`select hits from hdc_rate_limits where code = $1`, [key])).rows[0]?.hits;
  // На границе квоты организации запрос пользователя учитывается, поиск уже не запускается.
  await pools.root.query(`insert into hdc_rate_limits (code, window_on, hits, expires_on)
    values ($1, now(), $2, now() + interval '1 hour')`, [org, RATE_RULES.kbSuggestPerOrg.limit]);
  const byOrg = await countTx(() => suggest(ctx, input));
  expect(byOrg.result).toEqual({ items: [], limited: true });
  expect(await hits(user)).toBe(1);
  expect(await hits(org)).toBe(RATE_RULES.kbSuggestPerOrg.limit + 1);
  // Пользователь достиг своего предела. Счётчик организации больше не трогаем.
  await pools.root.query(`update hdc_rate_limits set hits = $2 where code = $1`, [user, RATE_RULES.kbSuggestPerUser.limit]);
  const byUser = await countTx(() => suggest(ctx, input));
  expect(byUser.result).toEqual({ items: [], limited: true });
  expect(await hits(user)).toBe(RATE_RULES.kbSuggestPerUser.limit + 1);
  expect(await hits(org)).toBe(RATE_RULES.kbSuggestPerOrg.limit + 1);
  expect(byUser).toMatchObject({ app: 1, auth: 0, nested: [] });
  expect(byOrg).toMatchObject({ app: 1, auth: 0, nested: [] });
});

// ТЗ 14.5: подсказка решений 30 в минуту на пользователя (волна 7, T6).
test('предел частоты: 30 запросов в минуту на пользователя, сверх предела блок не показывается', async () => {
  await ORDER_STOCK();
  const ctx = await clientCtx(f.aUser);
  for (let i = 0; i < 30; i++) expect((await suggestForClient(ctx, { text: `нет остатка ${i}`, sessionId: randomUUID(), locale: 'ru' })).limited).toBe(false);
  expect(await suggestForClient(ctx, { text: 'нет остатка на складе при сохранении заказа', sessionId: randomUUID(), locale: 'ru' })).toEqual({ items: [], limited: true });
  // Другой пользователь той же организации не задет (предел организации 600 в час).
  expect((await ask('при сохранении заказа ошибка: нет остатка на складе', randomUUID(), f.aAdmin)).items).toHaveLength(1);
  await expect(suggestForClient(ctx, { text: 'x'.repeat(501), sessionId: randomUUID(), locale: 'ru' })).rejects.toMatchObject({ code: 'invalid_input' });
});

test('исходы: одна строка на сессию формы, запрос только HMAC, помогло, не помогло, обращение создано', async () => {
  const s = await ORDER_STOCK();
  const session = randomUUID();
  const text = 'при сохранении заказа ошибка: нет остатка на складе';
  await ask(text, session);
  await ask(`${text}, что делать`, session);
  const rows = (await pools.root.query(`select * from hdk_deflection_events where session_id = $1`, [session])).rows;
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ org_id: f.orgA.orgId, user_id: f.aUser.userId, outcome: 'left', zone: 'portal', shown_article_ids: [s.articleId], ticket_id: null });
  expect(rows[0].query_hash).toMatch(/^[0-9a-f]{64}$/);
  expect(JSON.stringify(rows[0])).not.toContain('остатка');
  // Показ решения в сессии считается один раз.
  expect((await pools.root.query(`select shown_count from hdk_articles where article_id = $1`, [s.articleId])).rows[0].shown_count).toBe(1);
  // Чужая сессия: пользователь другой организации не меняет строку.
  await ask(text, session, f.bUser);
  await recordSuggestNotHelped(await clientCtx(f.bUser), { sessionId: session });
  expect((await pools.root.query(`select user_id, outcome from hdk_deflection_events where session_id = $1`, [session])).rows).toEqual([{ user_id: f.aUser.userId, outcome: 'left' }]);
  // "Помогло" со страницы решения с ?s= обновляет исход сессии (решение 12).
  await recordSolutionFeedback(await clientCtx(f.aUser), { number: s.number, outcome: 'helped', sessionId: session });
  expect((await pools.root.query(`select outcome from hdk_deflection_events where session_id = $1`, [session])).rows[0].outcome).toBe('helped');
  await recordSuggestNotHelped(await clientCtx(f.aUser), { sessionId: session });
  expect((await pools.root.query(`select outcome from hdk_deflection_events where session_id = $1`, [session])).rows[0].outcome).toBe('not_helped');
  await recordSuggestTicket(await clientCtx(f.aUser), { sessionId: session, ticketId: f.tickets.aOrg.ticketId });
  expect((await pools.root.query(`select outcome, ticket_id from hdk_deflection_events where session_id = $1`, [session])).rows[0]).toEqual({ outcome: 'ticket_created', ticket_id: f.tickets.aOrg.ticketId });
  // После создания обращения "не помогло" исход не меняет.
  await recordSuggestNotHelped(await clientCtx(f.aUser), { sessionId: session });
  expect((await pools.root.query(`select outcome from hdk_deflection_events where session_id = $1`, [session])).rows[0].outcome).toBe('ticket_created');
  // Без показа строки исходов нет.
  const empty = randomUUID();
  await ask('совсем другое описание без решений', empty);
  expect((await pools.root.query(`select 1 from hdk_deflection_events where session_id = $1`, [empty])).rowCount).toBe(0);
});

test('связанные решения сотрудника: по теме обращения среди решений для клиентов и внутренних', async () => {
  const open = await ORDER_STOCK();
  const inner = await solution('Ошибка остатка на складе при сохранении заказа', 'Остаток склада расходится при сохранении заказа', 'Пересчитайте остатки склада', { audience: 'internal' });
  await pools.root.query(`update hdt_tickets set title = 'Заказ не сохраняется: ошибка остатка на складе' where ticket_id = $1`, [f.tickets.aOrg.ticketId]);
  const related = await relatedSolutions(staffCtx(f.l1), { ticketId: f.tickets.aOrg.ticketId });
  expect(related.map((r) => r.number).sort()).toEqual([open.number, inner.number].sort());
  expect(related.find((r) => r.number === inner.number)?.audience).toBe('internal');
});

test('два одновременных первых показа разных решений сохраняют оба решения и оба счётчика', async () => {
  const a = await ORDER_STOCK();
  const b = await solution('Чек не печатается на кассе', 'Касса не печатает чек после оплаты', 'Перезапустите принтер чеков');
  const ctx = await clientCtx(f.aUser);
  const sessionId = randomUUID();
  const show = (text: string) => suggestForClient(ctx, { text, sessionId, locale: 'ru' });
  const locker = await pools.root.connect();
  const calls: ReturnType<typeof show>[] = [];
  let done: Promise<unknown> | undefined;
  try {
    await locker.query('begin');
    // SHARE разрешает SELECT FOR UPDATE пустой сессии, задерживает обе вставки.
    await locker.query('lock table hdk_deflection_events in share mode');
    calls.push(show('при сохранении заказа ошибка: нет остатка на складе'), show('касса не печатает чек после оплаты'));
    done = Promise.allSettled(calls);
    await expect.poll(async () => (await locker.query(`select distinct pid from pg_locks
      where relation = 'hdk_deflection_events'::regclass and mode = 'RowExclusiveLock' and not granted`)).rowCount,
    { timeout: 5000 }).toBe(2);
  } finally {
    try {
      await locker.query('commit');
    } finally {
      locker.release();
      await done;
    }
  }
  const results = await Promise.all(calls);
  expect(results.map(result => result.items.map(item => item.number))).toEqual([[a.number], [b.number]]);
  const events = async () => (await pools.root.query(`select user_id, org_id, zone, shown_article_ids, query_hash
    from hdk_deflection_events where session_id=$1`, [sessionId])).rows;
  const rows = await events();
  const ids = [a.articleId, b.articleId].sort();
  expect(rows).toMatchObject([{ user_id: f.aUser.userId, org_id: f.orgA.orgId, zone: 'portal' }]);
  expect([...rows[0].shown_article_ids].sort()).toEqual(ids);
  await ask('касса не печатает чек после оплаты', sessionId, f.bUser);
  expect(await events()).toEqual(rows);
  const counts = await pools.root.query('select shown_count from hdk_articles where article_id = any($1::uuid[])', [ids]);
  expect(counts.rows).toEqual([{ shown_count: 1 }, { shown_count: 1 }]);
});

test('при 50 показах новая статья вытесняет старейшую, повтор и чужой запрос не меняют список', async () => {
  const a = await ORDER_STOCK();
  const b = await solution('Чек не печатается на кассе', 'Касса не печатает чек после оплаты', 'Перезапустите принтер чеков');
  const ctx = await clientCtx(f.aUser);
  const sessionId = randomUUID();
  const text = 'при сохранении заказа ошибка: нет остатка на складе';
  const other = 'касса не печатает чек после оплаты';
  await suggestForWidget(ctx, { sessionId, text, locale: 'ru' });
  await recordSuggestNotHelped(ctx, { sessionId });
  const original = [...Array.from({ length: 49 }, () => randomUUID()), a.articleId];
  await pools.root.query('update hdk_deflection_events set shown_article_ids=$1 where session_id=$2', [original, sessionId]);
  const state = async () => (await pools.root.query(`select zone, outcome, query_hash, shown_article_ids, created_on
    from hdk_deflection_events where session_id=$1`, [sessionId])).rows[0];
  const before = await state();
  await ask(other, sessionId, f.aAdmin);
  await ask(other, sessionId, f.bUser);
  expect(await state()).toEqual(before);
  await Promise.all([ask(other, sessionId), ask(other, sessionId)]);
  const after = await state();
  expect(after).toMatchObject({
    zone: 'widget', outcome: 'not_helped', created_on: before.created_on, shown_article_ids: [...original.slice(1), b.articleId],
  });
  expect(after.query_hash).not.toBe(before.query_hash);
  await ask(text, sessionId);
  expect(await state()).toEqual({ ...after, query_hash: before.query_hash });
  const counts = await pools.root.query('select shown_count from hdk_articles where article_id = any($1::uuid[])', [[a.articleId, b.articleId]]);
  expect(counts.rows).toEqual([{ shown_count: 1 }, { shown_count: 1 }]);
});

test('I6c: показанные в сессии решения копятся, показ считается один раз на решение, "Помогло" по решению, показанному раньше, засчитывается (0057)', async () => {
  const a = await ORDER_STOCK();
  const b = await solution('Чек не печатается на кассе', 'Касса не печатает чек после оплаты', 'Перезапустите принтер чеков');
  const session = randomUUID();
  const first = await ask('при сохранении заказа ошибка: нет остатка на складе', session);
  expect(first.items.map((i) => i.number)).toContain(a.number);
  const second = await ask('касса не печатает чек после оплаты', session);
  expect(second.items.map((i) => i.number)).toContain(b.number);
  await ask('при сохранении заказа ошибка: нет остатка на складе', session);
  const row = (await pools.root.query(`select shown_article_ids from hdk_deflection_events where session_id = $1`, [session])).rows[0];
  expect([...row.shown_article_ids].sort()).toEqual(expect.arrayContaining([a.articleId, b.articleId]));
  const counts = await pools.root.query(`select article_id, shown_count from hdk_articles where article_id = any($1::uuid[])`, [[a.articleId, b.articleId]]);
  for (const r of counts.rows) expect(r.shown_count, r.article_id).toBe(1);
  // Клиент открыл решение B, показанное раньше последнего показа, и нажал "Помогло".
  await ask('при сохранении заказа ошибка: нет остатка на складе', session);
  await recordSolutionFeedback(await clientCtx(f.aUser), { number: b.number, outcome: 'helped', sessionId: session });
  expect((await pools.root.query(`select outcome from hdk_deflection_events where session_id = $1`, [session])).rows[0].outcome).toBe('helped');
});
