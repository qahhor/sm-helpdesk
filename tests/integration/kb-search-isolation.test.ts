import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { runSearchSync, type SearchReader } from '@/modules/hdc/api';
import { MemoryJobQueue, setJobQueueForTests, createStubSearch, setSearchForTests, setSearchKeysForTests, type StubSearch } from '@/modules/hdc/testing';
import { createDraftArticle, readPublishedSolution } from '@/modules/hdk/api/articles';
import { solutionEditorState } from '@/modules/hdk/api/editor';
import { searchKb, suggestTitles } from '@/modules/hdk/api/kb-search';
import { publicSearchKb, publicSuggestTitles } from '@/modules/hdk/api/public';
import { publishSolution } from '@/modules/hdk/api/publish';
import { runIndexJob } from '@/modules/hdk/api/search-jobs';
import { suggestForClient, suggestForWidget } from '@/modules/hdk/api/suggest';
import { setEmbedderForTests } from '@/modules/hdk/embeddings';
import { createStubEmbedder } from '@/modules/hdk/embeddings/stub';
import type { ArticleType } from '@/modules/hdk/pref';
import { registerSearch } from '@/worker/search';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { asActor, pools, system } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';
import { withPublicAudience } from './isolation/seed-everything';

// Поиск и подсказки по справке: изоляция (веха K4, поток А, задача 3; KB-07, KB-65, K-I7, K-T2; решения 5, 6, 16 плана
// K4, решение владельца 0229, п. 2 и 3; "На что смотреть", п. 1). Уникальная фраза внутренней статьи не находится
// посетителем и клиентом; клиентская не находится посетителем; сотрудник с уровнем 0 не находит статью пространства
// ни поиском, ни подсказкой; подсказки только из заголовков; фрагмента для AI в выдаче и подсказках нет. Каждая
// проверка идёт двумя путями: списки SQL и слова из Typesense (заглушка, в том числе со сломанным фильтром ключа).

registerSearch();
const INDEX: SystemActor = { type: 'system', job: 'kb.index' };
let f: Fixture;
let stub: StubSearch;
let moduleId: string;
let serial = 0;
const newId = () => `ksi${String(++serial).padStart(9, '0')}`;
const p = (text: string) => ({ type: 'paragraph' as const, attrs: { id: newId() }, content: [{ type: 'text' as const, text }] });
const h = (text: string) => ({ type: 'heading' as const, attrs: { id: newId(), level: 2 as const }, content: [{ type: 'text' as const, text }] });
const long = (word: string) => Array.from({ length: 250 }, () => word).join(' ');

beforeEach(async () => {
  f = await seedTwoOrgs();
  stub = createStubSearch();
  setJobQueueForTests(new MemoryJobQueue());
  setEmbedderForTests(createStubEmbedder());
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('ksi-${Date.now()}-${Math.random()}', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`delete from hdk_search_documents`);
  await pools.root.query(`delete from hdc_search_outbox`);
  await pools.root.query(`delete from hdc_rate_limits`);
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["smartup.uz"]')`);
});
afterEach(() => {
  setJobQueueForTests(null);
  setEmbedderForTests(null);
  setSearchForTests(null);
  setSearchKeysForTests(null);
});

type Audience = 'public' | 'clients' | 'internal';
async function article(title: string, blocks: object[], audience: Audience, type: ArticleType = 'faq') {
  const created = await createDraftArticle(staffCtx(f.l1), { summary: 'Ответ коротко.', locale: 'ru', title, audience: audience === 'public' ? 'clients' : audience, type, moduleId, doc: { version: 1, blocks } });
  const state = await solutionEditorState(staffCtx(f.l1), { number: created.number });
  const outcome = await publishSolution(staffCtx(f.care), { number: created.number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, confirmFindings: false });
  expect(outcome.status).toBe('published');
  await runIndexJob(INDEX, { articleId: created.articleId });
  // Аудитория копии и строк индекса следует за статьёй каскадом; public ставит только суперпользователь (решение 0212).
  if (audience === 'public') await withPublicAudience(`update hdk_articles set audience = 'public' where article_id = $1`, [created.articleId]);
  return created;
}

/** Один и тот же набор проверок путём SQL и путём Typesense. */
async function bothPaths(check: (path: string) => Promise<void>) {
  await check('списки SQL');
  await runSearchSync(system, stub);
  setSearchForTests(stub);
  setSearchKeysForTests({ client: 'stub-client-search-key', staff: 'stub-staff-search-key' });
  const before = stub.calls;
  await check('слова из Typesense');
  expect(stub.calls, 'путь Typesense вызывался').toBeGreaterThan(before);
  // Фильтр ключа сломан: последнее слово остаётся за политикой RLS.
  stub.breakFilter(true);
  await check('Typesense со сломанным фильтром ключа');
  stub.breakFilter(false);
  setSearchForTests(null);
}

const numbers = (result: { articles: { number: number }[] }) => result.articles.map((a) => a.number).sort((a, b) => a - b);

test('уникальная фраза внутренней статьи не находится посетителем и клиентом; клиентская не находится посетителем (K-I7, K-T2)', async () => {
  const pub = await article('Печать накладной', [p('Кварцолит открытый: выберите формат A4 при печати накладной.')], 'public');
  const cli = await article('Накладная для клиентов', [p('Берилловый регламент: накладная печатается из карточки заказа.')], 'clients');
  const inner = await article('Накладная для сотрудников', [p('Циркониевый обход: накладную перепечатывает вторая линия.')], 'internal');
  const client = (await clientCtx(f.aUser)).actor;
  await bothPaths(async (path) => {
    // Общее слово "накладная": каждый видит только свою аудиторию.
    expect(numbers(await publicSearchKb({ text: 'накладная', locale: 'ru' })), path).toEqual([pub.number]);
    expect(numbers(await searchKb(client, { text: 'накладная', locale: 'ru' })), path).toEqual([pub.number, cli.number].sort((a, b) => a - b));
    expect(numbers(await searchKb(f.l1.actor, { text: 'накладная', locale: 'ru' })), path).toEqual([pub.number, cli.number, inner.number].sort((a, b) => a - b));
    // Уникальные фразы закрытых статей.
    for (const phrase of ['циркониевый обход', 'циркониевый', 'Накладная для сотрудников']) {
      expect((await publicSearchKb({ text: phrase, locale: 'ru' })).articles.filter((a) => a.number === inner.number), `${path}: ${phrase}`).toEqual([]);
      expect((await searchKb(client, { text: phrase, locale: 'ru' })).articles.filter((a) => a.number === inner.number), `${path}: ${phrase}`).toEqual([]);
    }
    for (const phrase of ['берилловый регламент', 'берилловый', 'Накладная для клиентов'])
      expect((await publicSearchKb({ text: phrase, locale: 'ru' })).articles.filter((a) => a.number === cli.number), `${path}: ${phrase}`).toEqual([]);
    expect(numbers(await searchKb(client, { text: 'берилловый регламент', locale: 'ru' })), path).toEqual([cli.number]);
    expect(numbers(await searchKb(f.l1.actor, { text: 'циркониевый обход', locale: 'ru' })), path).toEqual([inner.number]);
    // В ответе нет ни текста, ни заголовка, ни номера закрытой статьи.
    const visitor = JSON.stringify(await publicSearchKb({ text: 'накладная циркониевый берилловый', locale: 'ru' }));
    for (const secret of ['Циркониевый', 'Берилловый', 'для сотрудников', 'для клиентов', inner.articleId, cli.articleId]) expect(visitor, `${path}: ${secret}`).not.toContain(secret);
  });
});

test('выдача: статья один раз с лучшей частью, "Коротко" из копии читателя, признак уверенного совпадения', async () => {
  const a = await article('Работа со складом', [p('Вступление о складе.'), h('Приход товара'), p(long('приход')), h('Возврат поставщику'), p(long('рекламация')), p('Оформите возврат поставщику.')], 'clients');
  const client = (await clientCtx(f.aUser)).actor;
  await bothPaths(async (path) => {
    const found = await searchKb(client, { text: 'рекламация поставщику', locale: 'ru' });
    expect(found.articles, path).toEqual([{ articleId: a.articleId, number: a.number, slug: expect.any(String), title: 'Работа со складом', summary: 'Ответ коротко.', locale: 'ru', type: 'faq', audience: 'clients', section: null, updatedOn: expect.any(Date) }]);
    expect(found.hits, path).toHaveLength(1);
    const copy = (await pools.root.query(`select doc from hdk_published where article_id = $1`, [a.articleId])).rows[0].doc as { blocks: { attrs: { id: string } }[] };
    expect(found.hits[0], path).toMatchObject({ articleId: a.articleId, number: a.number, part: 2, heading: 'Возврат поставщику', blockIds: copy.blocks.slice(3).map((b) => b.attrs.id), confident: true, type: 'faq', audience: 'clients' });
    // Запрос из одного слова тоже ищет (в подсказке формы обращения он не ищет: FR-SOL-09).
    expect(numbers(await searchKb(client, { text: 'рекламация', locale: 'ru' })), path).toEqual([a.number]);
    expect((await searchKb(client, { text: 'я', locale: 'ru' })).articles, path).toEqual([]);
  });
});

test('SRCH1: доступ изменён между поиском и открытием, отставший индекс не возвращает статью и подсказку', async () => {
  const title = 'Передача ведомости';
  const item = await article(title, [p('Закрытый контрольный абзац.')], 'clients');
  const client = await clientCtx(f.aUser);
  await runSearchSync(system, stub);
  setSearchForTests(stub);
  setSearchKeysForTests({ client: 'stub-client-search-key', staff: 'stub-staff-search-key' });
  const query = { text: title, locale: 'ru' } as const;
  const prefix = { prefix: 'Передача', locale: 'ru' } as const;
  const initial = await searchKb(client.actor, query);
  expect(numbers(initial)).toEqual([item.number]);
  expect((await suggestTitles(client.actor, prefix)).map(s => s.number)).toEqual([item.number]);
  const open = { number: initial.articles[0]!.number, locale: 'ru' };
  await pools.root.query("update hdk_articles set audience = 'internal' where article_id = $1", [item.articleId]);
  stub.breakFilter(true);
  const before = stub.calls;
  expect(await readPublishedSolution(client, open)).toBeNull();
  const result = await searchKb(client.actor, query);
  expect(stub.calls).toBeGreaterThan(before);
  expect(result.articles).toEqual([]);
  expect(result.hits).toEqual([]);
  expect(await suggestTitles(client.actor, prefix)).toEqual([]);
  expect(await readPublishedSolution(staffCtx(f.care), open)).toMatchObject({ title });
});

test('сотрудник с уровнем 0 не находит статью пространства ни поиском, ни подсказкой', async () => {
  const inner = await article('Сброс очереди обмена', [p('Обмен с кассой завис, перезапустите службу обмена.')], 'internal');
  const open = await article('Обмен с кассой', [p('Проверьте подключение кассы к обмену.')], 'clients');
  const blind = await staffWithRole('agent_l2');
  const space = (await pools.root.query(`select space_id from hdk_published where article_id = $1`, [inner.articleId])).rows[0].space_id as string;
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, 0)`, [space, blind.userId]);
  await bothPaths(async (path) => {
    expect(numbers(await searchKb(f.l1.actor, { text: 'обмен кассой', locale: 'ru' })), path).toEqual([inner.number, open.number].sort((a, b) => a - b));
    expect(numbers(await searchKb(blind.actor, { text: 'обмен кассой', locale: 'ru' })), path).toEqual([open.number]);
    expect(numbers(await searchKb(blind.actor, { text: 'сброс очереди обмена', locale: 'ru' })), path).not.toContain(inner.number);
    expect((await suggestTitles(f.l1.actor, { prefix: 'Сброс оч', locale: 'ru' })).map((s) => s.number), path).toEqual([inner.number]);
    expect(await suggestTitles(blind.actor, { prefix: 'Сброс оч', locale: 'ru' }), path).toEqual([]);
    expect((await suggestTitles(blind.actor, { prefix: 'Обмен', locale: 'ru' })).map((s) => s.number), path).toEqual([open.number]);
  });
});

test('подсказки только из заголовков видимых статей; запрос другого пользователя в них не появляется (KB-65)', async () => {
  const pub = await article('Печать накладной на A4', [p('Мельхиоровый абзац про формат бумаги.')], 'public');
  const cli = await article('Печать этикеток', [p('Этикетки печатаются из карточки товара.')], 'clients');
  const inner = await article('Печать служебных отчётов', [p('Отчёты печатает вторая линия.')], 'internal');
  const client = (await clientCtx(f.aUser)).actor;
  const other = (await clientCtx(f.bUser)).actor;
  expect(await publicSuggestTitles({ prefix: 'Печ', locale: 'ru' })).toEqual([{ number: pub.number, slug: expect.any(String), title: 'Печать накладной на A4' }]);
  expect((await suggestTitles(client, { prefix: 'печ', locale: 'ru' })).map((s) => s.number).sort((a, b) => a - b)).toEqual([pub.number, cli.number].sort((a, b) => a - b));
  expect((await suggestTitles(f.l1.actor, { prefix: 'печать', locale: 'ru' })).map((s) => s.number)).toContain(inner.number);
  // Слово из текста, а не из заголовка, подсказки не даёт.
  expect(await publicSuggestTitles({ prefix: 'мельхиор', locale: 'ru' })).toEqual([]);
  expect(await suggestTitles(client, { prefix: 'мельхиор', locale: 'ru' })).toEqual([]);
  // Знаки шаблона в запросе остаются текстом.
  expect(await publicSuggestTitles({ prefix: '%', locale: 'ru' })).toEqual([]);
  expect(await publicSuggestTitles({ prefix: 'П_ч', locale: 'ru' })).toEqual([]);
  // Клиент ищет фразу, которой нет ни в одном заголовке: другой клиент, посетитель и сотрудник её в подсказках не видят.
  for (let i = 0; i < 3; i++) await searchKb(client, { text: 'вольфрамовый заказ ромашка', locale: 'ru' });
  await publicSearchKb({ text: 'вольфрамовый заказ ромашка', locale: 'ru' });
  for (const prefix of ['вольфрам', 'вольфрамовый заказ', 'ромашка']) {
    expect(await suggestTitles(other, { prefix, locale: 'ru' }), prefix).toEqual([]);
    expect(await publicSuggestTitles({ prefix, locale: 'ru' }), prefix).toEqual([]);
    expect(await suggestTitles(f.l1.actor, { prefix, locale: 'ru' }), prefix).toEqual([]);
  }
  // Не больше шести.
  for (let i = 1; i <= 7; i++) await article(`Печать документа номер ${i}`, [p('Текст.')], 'public');
  expect(await publicSuggestTitles({ prefix: 'Печать', locale: 'ru' })).toHaveLength(6);
});

test('фрагмент для AI: в выдаче и подсказках его нет ни у кого; с includeUnlisted он есть только среди найденных частей', async () => {
  const fragment = await article('Гарантия на весы', [p('Палладиевый срок гарантии на весы 12 месяцев.')], 'clients', 'ai_fragment');
  const faq = await article('Гарантия на сканер', [p('Срок гарантии на сканер 24 месяца.')], 'clients');
  const client = (await clientCtx(f.aUser)).actor;
  await bothPaths(async (path) => {
    for (const actor of [client, f.l1.actor]) {
      const found = await searchKb(actor, { text: 'срок гарантии', locale: 'ru' });
      expect(numbers(found), path).toEqual([faq.number]);
      expect(found.hits.map((hit) => hit.number), path).toEqual([faq.number]);
      const unique = await searchKb(actor, { text: 'палладиевый срок', locale: 'ru' });
      expect([...unique.articles.map((a) => a.number), ...unique.hits.map((hit) => hit.number)], path).not.toContain(fragment.number);
      expect((await searchKb(actor, { text: 'палладиевый', locale: 'ru' })).articles, path).toEqual([]);
      expect((await suggestTitles(actor, { prefix: 'Гарантия', locale: 'ru' })).map((s) => s.number), path).toEqual([faq.number]);
    }
    // Помощник первой линии и ответ AI ищут с includeUnlisted: фрагмент среди частей, но не среди статей выдачи.
    const assistant = await searchKb(client, { text: 'палладиевый срок гарантии', locale: 'ru', includeUnlisted: true });
    expect(assistant.hits.map((hit) => [hit.number, hit.type]), path).toContainEqual([fragment.number, 'ai_fragment']);
    expect(assistant.articles.map((a) => a.number), path).not.toContain(fragment.number);
  });
  // Публичный вызов includeUnlisted не принимает.
  await expect(publicSearchKb({ text: 'гарантия', locale: 'ru', includeUnlisted: true })).rejects.toMatchObject({ code: 'invalid_input' });
});

test('посетитель читает строки индекса только с аудиторией public (миграция 0201)', async () => {
  const pub = await article('Открытая статья', [p('Текст для всех.')], 'public');
  await article('Клиентская статья', [p('Текст для клиентов.')], 'clients');
  await article('Внутренняя статья', [p('Текст для сотрудников.')], 'internal');
  const rows = (await asActor(pools.app, { type: 'public' }, (c) => c.query(`select ref_id, audience, kind from hdk_search_documents`))).rows;
  expect(rows).toEqual([{ ref_id: pub.articleId, audience: 'public', kind: 'article' }]);
  // Записи у посетителя нет.
  await expect(asActor(pools.app, { type: 'public' }, (c) => c.query(`update hdk_search_documents set title = 'x'`))).resolves.toMatchObject({ rowCount: 0 });
  await expect(asActor(pools.app, { type: 'public' }, (c) => c.query(`delete from hdk_search_documents`))).resolves.toMatchObject({ rowCount: 0 });
});

test('client suggestion asks the word search without AI fragments, so they do not take the list places', async () => {
  // Проход исправлений K3 и K4, находка B-M6: подсказка формы и виджета отбрасывала фрагменты только после списка слов
  // Typesense (20 мест), и статья для чтения ниже двадцатого места в подсказку не попадала.
  await article('Сброс кеша отчётов', [p('Кеш отчётов сбрасывается кнопкой обновить данные')], 'clients');
  await runSearchSync(system, stub);
  const filters: string[] = [];
  const reader: SearchReader = {
    name: 'stub',
    searchIds: (scope, searches, opts) => {
      for (const search of searches) if (search.collection === 'solutions') filters.push(search.filterBy ?? '');
      return stub.searchIds(scope, searches, opts);
    },
  };
  setSearchForTests(reader);
  setSearchKeysForTests({ client: 'stub-client-search-key', staff: 'stub-staff-search-key' });
  for (const suggest of [suggestForClient, suggestForWidget]) {
    filters.length = 0;
    await suggest(await clientCtx(f.aUser), { text: 'Кеш отчётов сбрасывается кнопкой', sessionId: randomUUID(), locale: 'ru' });
    expect(filters.length, suggest.name).toBeGreaterThan(0);
    for (const filter of filters) expect(filter, suggest.name).toContain('article_type:!=');
  }
});
