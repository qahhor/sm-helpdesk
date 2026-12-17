import { afterEach, beforeEach, expect, test } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { saveSolutionDraft, saveSolutionMeta, solutionEditorState } from '@/modules/hdk/api/editor';
import { archiveSolution, publishSolution } from '@/modules/hdk/api/publish';
import { reconcileSearchIndex, runIndexJob } from '@/modules/hdk/api/search-jobs';
import { startEdit } from '@/modules/hdk/api/versions';
import { EmbeddingUnavailableError, setEmbedderForTests } from '@/modules/hdk/embeddings';
import { KB_EMBED_BATCH } from '@/modules/hdk/pref';
import { createStubEmbedder } from '@/modules/hdk/embeddings/stub';
import { staffCtx } from './helpers/auth';
import { captureQueries } from './helpers/bulk';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Индекс по частям (веха K4, поток А, задача 1; KB-07, ТЗ 18.8; решение 2 плана K4; "На что смотреть", п. 2).
// Публикация даёт строки частей; правка, убравшая раздел, удаляет его часть; архив и снятие копии удаляют все части
// каскадом; сужение аудитории меняет аудиторию всех частей; сверка находит расхождение.

const SYSTEM: SystemActor = { type: 'system', job: 'kb.index' };
let f: Fixture;
let moduleId: string;
let serial = 0;
const newId = () => `prt${String(++serial).padStart(9, '0')}`;

type Node = { type: string; attrs: Record<string, unknown>; content?: unknown[] };
const p = (text: string): Node => ({ type: 'paragraph', attrs: { id: newId() }, content: [{ type: 'text', text }] });
const h = (text: string): Node => ({ type: 'heading', attrs: { id: newId(), level: 2 }, content: [{ type: 'text', text }] });
const long = (word: string) => Array.from({ length: 120 }, () => word).join(' ');
const doc = (...blocks: Node[]) => ({ version: 1 as const, blocks });
/** Статья из вступления и трёх разделов: четыре части. */
const sections = () => [p('Вступление о складе.'), h('Приход товара'), p(long('приход')), h('Возврат поставщику'), p(long('возврат')), h('Инвентаризация склада'), p(long('пересчёт'))];

beforeEach(async () => {
  f = await seedTwoOrgs();
  setJobQueueForTests(new MemoryJobQueue());
  setEmbedderForTests(createStubEmbedder());
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('prt-${Date.now()}-${Math.random()}', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`delete from hdk_search_documents`);
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["smartup.uz"]')`);
});
afterEach(() => {
  setJobQueueForTests(null);
  setEmbedderForTests(null);
});

const author = () => staffCtx(f.l1);
const publisher = () => staffCtx(f.care);

async function published(title: string, blocks: Node[], audience: 'clients' | 'internal' = 'clients') {
  const created = await createDraftArticle(author(), { summary: 'Ответ коротко.', locale: 'ru', title, audience, type: 'faq', moduleId, doc: doc(...blocks) });
  const state = await solutionEditorState(author(), { number: created.number });
  const outcome = await publishSolution(publisher(), { number: created.number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, confirmFindings: false });
  expect(outcome.status).toBe('published');
  return created;
}

async function republish(number: number, title: string, blocks: Node[]) {
  const started = await startEdit(author(), { number, locale: 'ru' });
  if (!('versionId' in started)) throw new Error('нет опубликованной');
  const saved = await saveSolutionDraft(author(), { number, locale: 'ru', versionId: started.versionId, revision: started.revision, title, doc: doc(...blocks) });
  if (saved.status !== 'saved') throw new Error('не сохранено');
  expect((await publishSolution(publisher(), { number, locale: 'ru', versionId: saved.versionId, revision: saved.revision, confirmFindings: false })).status).toBe('published');
}

const rowsOf = (articleId: string) =>
  pools.root
    .query(
      `select search_document_id as id, part, heading, block_ids, title, body_text, audience, source_hash, embedding is not null as has_vector, embedding::text as vector
         from hdk_search_documents where ref_id = $1 order by locale, part`,
      [articleId],
    )
    .then((r) => r.rows as { id: string; part: number; heading: string | null; block_ids: string[]; title: string; body_text: string; audience: string; source_hash: string | null; has_vector: boolean; vector: string | null }[]);

test('публикация длинной статьи даёт строку на часть: заголовок раздела, блоки, общий отпечаток, вектор у каждой', async () => {
  const blocks = sections();
  const a = await published('Работа со складом', blocks);
  expect(await runIndexJob(SYSTEM, { articleId: a.articleId })).toEqual({ indexed: 1, removed: 0, embedded: 4 });
  const rows = await rowsOf(a.articleId);
  expect(rows.map((r) => [r.part, r.heading])).toEqual([
    [0, null],
    [1, 'Приход товара'],
    [2, 'Возврат поставщику'],
    [3, 'Инвентаризация склада'],
  ]);
  // Каждый блок верхнего уровня копии ровно в одной части, в порядке документа.
  const copy = (await pools.root.query(`select doc from hdk_published where article_id = $1`, [a.articleId])).rows[0].doc as { blocks: { attrs: { id: string } }[] };
  expect(rows.flatMap((r) => r.block_ids)).toEqual(copy.blocks.map((b) => b.attrs.id));
  expect(rows[0]!.body_text).toBe('Ответ коротко.\nВступление о складе.');
  expect(rows[2]!.body_text.startsWith('Возврат поставщику\n')).toBe(true);
  expect(new Set(rows.map((r) => r.title))).toEqual(new Set(['Работа со складом']));
  expect(new Set(rows.map((r) => r.source_hash)).size).toBe(1);
  expect(rows[0]!.source_hash).toMatch(/^[A-Za-z0-9_-]{32}$/);
  expect(rows.every((r) => r.has_vector)).toBe(true);
  // Повтор задачи ничего не пересчитывает, сверке делать нечего.
  expect(await runIndexJob(SYSTEM, { articleId: a.articleId })).toEqual({ indexed: 1, removed: 0, embedded: 0 });
  expect((await reconcileSearchIndex(SYSTEM)).articles).toBe(0);
});

test('правка, убравшая раздел, удаляет его часть; вектор сбрасывается только у изменившейся части', async () => {
  const blocks = sections();
  const a = await published('Работа со складом', blocks);
  await runIndexJob(SYSTEM, { articleId: a.articleId });
  const before = await rowsOf(a.articleId);
  // Раздел "Инвентаризация склада" убран, текст раздела "Возврат поставщику" изменён, остальное прежнее.
  const edited = [...blocks.slice(0, 4), p(long('рекламация'))];
  await republish(a.number, 'Работа со складом', edited);
  // Строки частей сразу после публикации ещё прежние (индекс пишет задача), но лишней части быть не должно после задачи.
  const result = await runIndexJob(SYSTEM, { articleId: a.articleId });
  expect(result).toEqual({ indexed: 1, removed: 1, embedded: 1 });
  const after = await rowsOf(a.articleId);
  expect(after.map((r) => [r.part, r.heading])).toEqual([
    [0, null],
    [1, 'Приход товара'],
    [2, 'Возврат поставщику'],
  ]);
  expect(JSON.stringify(after)).not.toContain('пересчёт');
  expect(after[2]!.body_text).toContain('рекламация');
  // Неизменившиеся части сохранили строку и вектор; изменившаяся получила новый.
  expect(after[0]!.vector).toBe(before[0]!.vector);
  expect(after[1]!.vector).toBe(before[1]!.vector);
  expect(after[2]!.vector).not.toBe(before[2]!.vector);
  expect(new Set(after.map((r) => r.source_hash)).size).toBe(1);
  expect(after[0]!.source_hash).not.toBe(before[0]!.source_hash);
  // Статья сократилась до одной записи: остаётся часть 0 со всеми блоками.
  await republish(a.number, 'Работа со складом', [p('Короткий текст о складе.')]);
  await runIndexJob(SYSTEM, { articleId: a.articleId });
  expect((await rowsOf(a.articleId)).map((r) => [r.part, r.heading, r.body_text])).toEqual([[0, null, 'Короткий текст о складе.']]);
});

test('архив удаляет все части; снятие копии для читателей удаляет их каскадом', async () => {
  const a = await published('Работа со складом', sections());
  await runIndexJob(SYSTEM, { articleId: a.articleId });
  expect(await rowsOf(a.articleId)).toHaveLength(4);
  await archiveSolution(publisher(), { number: a.number });
  expect(await rowsOf(a.articleId)).toEqual([]);
  expect(await runIndexJob(SYSTEM, { articleId: a.articleId })).toEqual({ indexed: 0, removed: 0, embedded: 0 });

  const b = await published('Работа с кассой', sections());
  await runIndexJob(SYSTEM, { articleId: b.articleId });
  expect(await rowsOf(b.articleId)).toHaveLength(4);
  // Копия снята с публикации: строки частей уходят внешним ключом, без задачи.
  await pools.root.query(`delete from hdk_published where article_id = $1`, [b.articleId]);
  expect(await rowsOf(b.articleId)).toEqual([]);
});

test('сужение аудитории меняет аудиторию всех частей сразу, до задачи индекса', async () => {
  const a = await published('Работа со складом', sections());
  await runIndexJob(SYSTEM, { articleId: a.articleId });
  expect((await rowsOf(a.articleId)).map((r) => r.audience)).toEqual(['clients', 'clients', 'clients', 'clients']);
  await saveSolutionMeta(author(), { number: a.number, moduleId, audience: 'internal' });
  expect((await rowsOf(a.articleId)).map((r) => r.audience)).toEqual(['internal', 'internal', 'internal', 'internal']);
});

test('сверка находит расхождение: потерянная часть, лишняя часть, чужой отпечаток, строка до вехи K4', async () => {
  const a = await published('Работа со складом', sections());
  await runIndexJob(SYSTEM, { articleId: a.articleId });
  const healthy = await rowsOf(a.articleId);
  const check = async (label: string) => {
    const result = await reconcileSearchIndex(SYSTEM);
    expect(result, label).toMatchObject({ articles: 1, failed: 0 });
    const rows = await rowsOf(a.articleId);
    expect(rows.map((r) => [r.part, r.heading, r.body_text, r.source_hash, r.has_vector]), label).toEqual(healthy.map((r) => [r.part, r.heading, r.body_text, r.source_hash, true]));
    expect((await reconcileSearchIndex(SYSTEM)).articles, label).toBe(0);
  };
  await pools.root.query(`delete from hdk_search_documents where ref_id = $1 and part = 2`, [a.articleId]);
  await check('потерянная часть');
  await pools.root.query(
    `insert into hdk_search_documents (published_id, ref_id, kind, article_type, locale, title, body_text, audience, part, heading, source_hash)
     select published_id, ref_id, kind, article_type, locale, title, 'Прежний раздел', audience, 9, 'Прежний раздел', source_hash from hdk_search_documents where ref_id = $1 and part = 0`,
    [a.articleId],
  );
  await check('лишняя часть');
  // Правило деления сменилось (план HDK2, М29): строки построены по прежнему правилу, их отпечаток другой.
  await pools.root.query(`update hdk_search_documents set source_hash = 'x', parts_rule = 0 where ref_id = $1`, [a.articleId]);
  await check('чужой отпечаток');
  // Строка этапа 1: одна запись на статью и язык без отпечатка и блоков, с текстом всей копии.
  await pools.root.query(`delete from hdk_search_documents where ref_id = $1 and part > 0`, [a.articleId]);
  await pools.root.query(`update hdk_search_documents set source_hash = null, block_ids = '{}', copy_modified_on = null, parts_rule = null, body_text = (select body_text from hdk_published where article_id = $1) where ref_id = $1`, [a.articleId]);
  await check('строка до вехи K4');
});

test('короткая статья остаётся одной записью с текстом копии и блоками; идея не делится', async () => {
  const a = await published('Заказ не сохраняется', [p('При сохранении заказа выходит ошибка остатка.'), h('Что сделать'), p('Откройте Склад, затем Остатки.')]);
  await runIndexJob(SYSTEM, { articleId: a.articleId });
  const copy = (await pools.root.query(`select body_text, doc from hdk_published where article_id = $1`, [a.articleId])).rows[0] as { body_text: string; doc: { blocks: { attrs: { id: string } }[] } };
  const rows = await rowsOf(a.articleId);
  expect(rows.map((r) => [r.part, r.heading, r.body_text, r.block_ids])).toEqual([[0, null, copy.body_text, copy.doc.blocks.map((b) => b.attrs.id)]]);
  // Часть больше нуля у идеи база не принимает.
  await expect(
    pools.root.query(`insert into hdk_search_documents (ref_id, kind, locale, title, body_text, audience, part) values (uuidv7(), 'idea', 'ru', 'Идея', 'Текст', 'clients', 1)`),
  ).rejects.toMatchObject({ constraint: 'hdk_search_documents_c8' });
});

// HDK1 М1 (решение 0513): части длинной статьи уходят в сервис векторов пачками по KB_EMBED_BATCH, векторы пишутся
// после каждой пачки. Сбой второй пачки оставляет векторы первой; повтор задачи досчитывает только остальное.
test('HDK1 М1: векторы пачками, сбой второй пачки оставляет векторы первой', async () => {
  const blocks = [p('Вступление.'), ...Array.from({ length: 20 }, (_, i) => [h(`Раздел ${i + 1}`), p(long(`слово${i}`))]).flat()];
  const a = await published('Большая статья', blocks);
  const stub = createStubEmbedder();
  const sizes: number[] = [];
  setEmbedderForTests({ ...stub, embed: async (texts, opts) => {
    sizes.push(texts.length);
    if (sizes.length === 2) throw new EmbeddingUnavailableError('timeout');
    return stub.embed(texts, opts);
  } });
  await expect(runIndexJob(SYSTEM, { articleId: a.articleId })).rejects.toBeInstanceOf(EmbeddingUnavailableError);
  expect(sizes).toEqual([KB_EMBED_BATCH, 21 - KB_EMBED_BATCH]);
  expect((await rowsOf(a.articleId)).filter((r) => r.has_vector)).toHaveLength(KB_EMBED_BATCH);
  sizes.length = 0;
  setEmbedderForTests({ ...stub, embed: async (texts, opts) => (sizes.push(texts.length), stub.embed(texts, opts)) });
  expect(await runIndexJob(SYSTEM, { articleId: a.articleId })).toMatchObject({ embedded: 21 - KB_EMBED_BATCH });
  expect(sizes).toEqual([21 - KB_EMBED_BATCH]);
});

test('HDK2 М28: повторный kb.index без изменений не переписывает строки частей', async () => {
  const a = await published('Склад без перемен', sections());
  await runIndexJob(SYSTEM, { articleId: a.articleId });
  const versions = () => pools.root.query(`select part, xmin::text as v from hdk_search_documents where ref_id = $1 order by locale, part`, [a.articleId]).then((r) => r.rows);
  const before = await versions();
  expect(before).toHaveLength(4);
  expect(await runIndexJob(SYSTEM, { articleId: a.articleId })).toMatchObject({ indexed: 1, removed: 0, embedded: 0 });
  // Строка, которую не переписывали, сохраняет номер транзакции записи: индекс HNSW и таблица не растут.
  expect(await versions()).toEqual(before);
});

test('HDK2 М29: сверка не читает документ копии, индекс которой построен после её последнего изменения', async () => {
  const a = await published('Склад для сверки', sections());
  const b = await published('Касса для сверки', sections());
  await runIndexJob(SYSTEM, { articleId: a.articleId });
  await runIndexJob(SYSTEM, { articleId: b.articleId });
  const { result, queries } = await captureQueries(() => reconcileSearchIndex(SYSTEM));
  expect(result.articles).toBe(0);
  expect(queries.filter((q) => /hdk_published/.test(q.text) && /\bp\.doc\b|"doc"/.test(q.text)).map((q) => q.text)).toEqual([]);
  // Копия изменилась после построения индекса (задача индекса потерялась): документ читается, расхождение найдено.
  await pools.root.query(`update hdk_published set summary = 'Ответ иначе.' where article_id = $1`, [b.articleId]);
  const again = await captureQueries(() => reconcileSearchIndex(SYSTEM));
  expect(again.result.articles).toBe(1);
  expect(again.queries.some((q) => /hdk_published/.test(q.text) && /\bp\.doc\b|"doc"/.test(q.text))).toBe(true);
});
