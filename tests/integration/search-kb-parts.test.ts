import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { createStubSearch, runSearchSync, setSearchForTests, setSearchKeysForTests, type StubSearch } from '@/modules/hdc/api';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { saveSolutionDraft, solutionEditorState } from '@/modules/hdk/api/editor';
import { publishSolution } from '@/modules/hdk/api/publish';
import { startEdit } from '@/modules/hdk/api/versions';
import { typesenseWords } from '@/modules/hdk/core/word-search';
import { registerSearch } from '@/worker/search';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { pools, system } from './helpers/db';
import { liveSearch, typesenseSkip } from './helpers/search';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Typesense по частям (веха K4, поток А, задача 2; KB-07, решение 4 плана K4; "На что смотреть", п. 1 и 2):
// документ на часть статьи, после сокращения статьи документы лишних частей удалены из коллекции; сотрудник с уровнем
// 0 в пространстве не получает его документов ещё до чтения строк под RLS (фильтр пространств в ключе).

registerSearch();
let f: Fixture;
let stub: StubSearch;
let moduleId: string;
let serial = 0;
const newId = () => `skp${String(++serial).padStart(9, '0')}`;

type Node = { type: string; attrs: Record<string, unknown>; content?: unknown[] };
const p = (text: string): Node => ({ type: 'paragraph', attrs: { id: newId() }, content: [{ type: 'text', text }] });
const h = (text: string): Node => ({ type: 'heading', attrs: { id: newId(), level: 2 }, content: [{ type: 'text', text }] });
const long = (word: string) => Array.from({ length: 250 }, () => word).join(' ');
const doc = (...blocks: Node[]) => ({ version: 1 as const, blocks });
const sections = () => [p('Вступление о складе.'), h('Приход товара'), p(long('приход')), h('Возврат поставщику'), p(long('рекламация')), h('Инвентаризация склада'), p(long('пересчёт'))];

beforeEach(async () => {
  f = await seedTwoOrgs();
  stub = createStubSearch();
  setJobQueueForTests(new MemoryJobQueue());
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('skp-${Date.now()}-${Math.random()}', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`delete from hdc_search_outbox`);
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["smartup.uz"]')`);
});
afterEach(() => {
  setJobQueueForTests(null);
  setSearchForTests(null);
  setSearchKeysForTests(null);
});

const author = () => staffCtx(f.l1);
const publisher = () => staffCtx(f.care);

async function published(title: string, blocks: Node[], audience: 'clients' | 'internal' = 'clients', locale: 'ru' | 'uz' = 'ru') {
  const created = await createDraftArticle(author(), { summary: locale === 'uz' ? 'Qisqa javob.' : 'Ответ коротко.', locale, title, audience, type: 'faq', moduleId, doc: doc(...blocks) });
  const state = await solutionEditorState(author(), { number: created.number });
  expect((await publishSolution(publisher(), { number: created.number, locale, versionId: state!.current.versionId, revision: state!.current.revision, confirmFindings: locale === 'uz' })).status).toBe('published');
  return created;
}

async function republish(number: number, title: string, blocks: Node[]) {
  const started = await startEdit(author(), { number, locale: 'ru' });
  if (!('versionId' in started)) throw new Error('нет опубликованной');
  const saved = await saveSolutionDraft(author(), { number, locale: 'ru', versionId: started.versionId, revision: started.revision, title, doc: doc(...blocks) });
  if (saved.status !== 'saved') throw new Error('не сохранено');
  expect((await publishSolution(publisher(), { number, locale: 'ru', versionId: saved.versionId, revision: saved.revision, confirmFindings: false })).status).toBe('published');
}

const spaceOf = async (articleId: string) => (await pools.root.query(`select space_id from hdk_published where article_id = $1`, [articleId])).rows[0].space_id as string;

test('документ на часть статьи: идентификатор, часть, пространство, вид, текст раздела', async () => {
  const a = await published('Работа со складом', sections());
  await runSearchSync(system, stub);
  const docs = stub.documents('solutions').sort((x, y) => Number(x.part) - Number(y.part));
  expect(docs.map((d) => [d.id, d.part])).toEqual([
    [`${a.articleId}_ru`, 0],
    [`${a.articleId}_ru_1`, 1],
    [`${a.articleId}_ru_2`, 2],
    [`${a.articleId}_ru_3`, 3],
  ]);
  const space = await spaceOf(a.articleId);
  for (const d of docs) expect([d.article_id, d.locale, d.audience, d.space_id, d.article_type, d.title_ru], d.id).toEqual([a.articleId, 'ru', 'clients', space, 'faq', 'Работа со складом']);
  expect(docs[0]!.body_ru).toBe('Ответ коротко.\nВступление о складе.');
  expect(String(docs[2]!.body_ru).startsWith('Возврат поставщику\n')).toBe(true);
  expect(String(docs[2]!.body_ru)).not.toContain('пересчёт');
});

test('после сокращения статьи документы лишних частей удалены из коллекции', async () => {
  const blocks = sections();
  const a = await published('Работа со складом', blocks);
  await runSearchSync(system, stub);
  expect(stub.documents('solutions')).toHaveLength(4);
  // Убраны два последних раздела.
  await republish(a.number, 'Работа со складом', blocks.slice(0, 3));
  await runSearchSync(system, stub);
  const left = stub.documents('solutions');
  expect(left.map((d) => d.id).sort()).toEqual([`${a.articleId}_ru`, `${a.articleId}_ru_1`]);
  expect(JSON.stringify(left)).not.toContain('рекламация');
  expect(JSON.stringify(left)).not.toContain('пересчёт');
});

test('выдача группируется по статье и языку: одна строка на статью с лучшей частью', async () => {
  const a = await published('Работа со складом', sections());
  await runSearchSync(system, stub);
  setSearchForTests(stub);
  setSearchKeysForTests({ client: 'stub-client-search-key', staff: 'stub-staff-search-key' });
  const client = (await clientCtx(f.aUser)).actor;
  // Слово "склад" стоит в заголовке статьи, то есть в каждой части: без группировки статья заняла бы четыре места.
  expect(await typesenseWords(client, 'kb', 'склад', ['ru'])).toHaveLength(1);
  // Слова раздела находят его часть.
  expect(await typesenseWords(client, 'kb', 'рекламация поставщику', ['ru'])).toEqual([{ refId: a.articleId, locale: 'ru', part: 2, allWords: true }]);
});

test('сотрудник с уровнем 0 не получает документов пространства даже до проверки после', async () => {
  const inner = await published('Сброс очереди обмена', [p('Обмен с кассой завис, перезапустите службу обмена.')], 'internal');
  const open = await published('Обмен с кассой', [p('Проверьте подключение кассы.')]);
  await runSearchSync(system, stub);
  setSearchForTests(stub);
  setSearchKeysForTests({ client: 'stub-client-search-key', staff: 'stub-staff-search-key' });
  const blind = await staffWithRole('agent_l2');
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, 0)`, [await spaceOf(inner.articleId), blind.userId]);
  const found = async (actor: Parameters<typeof typesenseWords>[0], kind: 'kb' | 'solutions') => ((await typesenseWords(actor, kind, 'обмен кассой', ['ru'])) ?? []).map((w) => w.refId).sort();
  const both = [inner.articleId, open.articleId].sort();
  for (const kind of ['kb', 'solutions'] as const) {
    // Обычный сотрудник получает документы обоих пространств.
    expect(await found(f.l1.actor, kind), kind).toEqual(both);
    // Уровень 0 во "Внутреннем": документ этого пространства не приходит из индекса вовсе.
    expect(await found(blind.actor, kind), kind).toEqual([open.articleId]);
  }
  // Отбор держит именно фильтр ключа: со сломанным фильтром заглушка отдала бы и закрытый документ.
  stub.breakFilter(true);
  expect(await found(blind.actor, 'kb')).toEqual(both);
});

describe.skipIf(typesenseSkip)('настоящий Typesense 30.2', () => {
  test('схема с частями принята, группировка по статье и языку, фильтр посетителя и пространств, удаление лишних частей', async () => {
    const live = await liveSearch();
    const pub = await published('Работа со складом', sections());
    const inner = await published('Склад: внутренний порядок', sections(), 'internal');
    await runSearchSync(system, live.writer);
    setSearchForTests(live.reader);
    setSearchKeysForTests({ client: live.keys.clientSearch, staff: live.keys.staffSearch });
    const client = (await clientCtx(f.aUser)).actor;
    const wait = async <T>(read: () => Promise<T>, ok: (value: T) => boolean) => {
      for (let i = 0; i < 40; i++) {
        const value = await read();
        if (ok(value)) return value;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      return read();
    };
    // Клиент: одна строка на статью, часть раздела по словам раздела; внутренней статьи нет.
    const grouped = await wait(() => typesenseWords(client, 'kb', 'склад', ['ru']), (hits) => (hits ?? []).length > 0);
    expect(grouped?.map((w) => w.refId)).toEqual([pub.articleId]);
    expect(await typesenseWords(client, 'kb', 'рекламация поставщику', ['ru'])).toEqual([{ refId: pub.articleId, locale: 'ru', part: 2, allWords: true }]);
    // Сотрудник: оба пространства; с уровнем 0 во "Внутреннем" только открытое.
    expect(((await typesenseWords(f.l1.actor, 'kb', 'склад', ['ru'])) ?? []).map((w) => w.refId).sort()).toEqual([pub.articleId, inner.articleId].sort());
    const blind = await staffWithRole('agent_l2');
    await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, 0)`, [await spaceOf(inner.articleId), blind.userId]);
    expect(((await typesenseWords(blind.actor, 'kb', 'склад', ['ru'])) ?? []).map((w) => w.refId)).toEqual([pub.articleId]);
    // Сотрудник без единого пространства: пустая выдача, а не отказ и не выдача без фильтра.
    await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) select space_id, $1, 0 from hdk_spaces on conflict do nothing`, [blind.userId]);
    expect(await typesenseWords(blind.actor, 'kb', 'склад', ['ru'])).toEqual([]);
    // Сокращение статьи: документы лишних частей уходят из настоящей коллекции.
    await republish(pub.number, 'Работа со складом', sections().slice(0, 3));
    await runSearchSync(system, live.writer);
    const ids = [...(await live.writer.exportDocs('solutions')).keys()].filter((id) => id.startsWith(pub.articleId)).sort();
    expect(ids).toEqual([`${pub.articleId}_ru`, `${pub.articleId}_ru_1`]);
  });

  // План IMP1, решение 2: статья в новой записи (õ, ğ, ş, ç) находится вопросом кириллицей, старой и новой латиницей,
  // в том числе с ё и начальным е кириллицы (поля *_fold, foldText). "ёрдам" здесь не годится: это вежливое слово из
  // списка стоп-слов узбекского.
  test('узбекская статья в новой записи находится кириллицей, старой и новой латиницей', async () => {
    const live = await liveSearch();
    const uz = await published('Hisobotni õçiriş', [p('Hisobotni õçiriş uçun yozilgan yoki yetkazib berilgan hisobotni tanlang.')], 'clients', 'uz');
    await published('Работа со складом', sections());
    await runSearchSync(system, live.writer);
    setSearchForTests(live.reader);
    setSearchKeysForTests({ client: live.keys.clientSearch, staff: live.keys.staffSearch });
    const client = (await clientCtx(f.aUser)).actor;
    const refs = async (q: string) => ((await typesenseWords(client, 'kb', q, ['uz', 'ru', 'en'])) ?? []).map((w) => w.refId);
    for (let i = 0; i < 40 && (await refs('hisobotni õçiriş')).length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 50));
    for (const q of ['ҳисоботни ўчириш', "hisobotni o'chirish", 'hisobotni oʻchirish', 'hisobotni õçiriş', 'ёзилган', 'етказиб берилган']) expect((await refs(q))[0], q).toBe(uz.articleId);
  });
});
