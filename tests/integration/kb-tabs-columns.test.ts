import { afterEach, beforeEach, expect, test } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { createDraftArticle, readPublishedSolution } from '@/modules/hdk/api/articles';
import { solutionEditorState } from '@/modules/hdk/api/editor';
import { searchKb } from '@/modules/hdk/api/kb-search';
import { publishSolution } from '@/modules/hdk/api/publish';
import { runIndexJob } from '@/modules/hdk/api/search-jobs';
import { setEmbedderForTests } from '@/modules/hdk/embeddings';
import { createStubEmbedder } from '@/modules/hdk/embeddings/stub';
import { registerSearch } from '@/worker/search';
import { clientCtx, staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { READY } from './helpers/kb-flow';
import { article, readerStaff } from './helpers/kb-reader';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Вкладки и колонки в статье (план EXT1-4, шаг 4b; решение 0345): сервер принимает их той же схемой, что редактор,
// копия клиента их сохраняет, а поиск находит текст второй вкладки и второй колонки, а не только видимой первой.

registerSearch();
const INDEX: SystemActor = { type: 'system', job: 'kb.index' };
let f: Fixture;
let moduleId: string;
let serial = 0;
const newId = () => `ktab${String(++serial).padStart(8, '0')}`;
const t = (text: string) => [{ type: 'text', text }];
const p = (text: string) => ({ type: 'paragraph', attrs: { id: newId() }, content: t(text) });
const tab = (title: string, ...body: unknown[]) => ({ type: 'tab', attrs: { id: newId() }, content: [{ type: 'tabTitle', content: t(title) }, ...body] });

beforeEach(async () => {
  f = await seedTwoOrgs();
  setJobQueueForTests(new MemoryJobQueue());
  setEmbedderForTests(createStubEmbedder());
  setAiClientForTests(new StubAiClient());
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ($1, $2) returning module_id`, [`ktab-${Date.now()}`, JSON.stringify({ ru: 'Склад' })])).rows[0].module_id;
  await pools.root.query(`delete from hdk_search_documents`);
  await pools.root.query(`delete from hdc_search_outbox`);
  await pools.root.query(`delete from hdc_rate_limits`);
});
afterEach(() => {
  setJobQueueForTests(null);
  setEmbedderForTests(null);
  setAiClientForTests();
});

test('вкладки и колонки публикуются, копия клиента их хранит, поиск находит текст второй вкладки', async () => {
  const doc = {
    version: 1,
    blocks: [
      p('Установка приложения на кассу.'),
      { type: 'tabs', attrs: { id: newId() }, content: [tab('Windows', p('Запустите установщик с диска.')), tab('Android', p('Скачайте приложение из магазина Huawei AppGallery.'))] },
      { type: 'columns', attrs: { id: newId() }, content: [{ type: 'column', content: [p('Было: печать чека вручную.')] }, { type: 'column', content: [p('Стало: фискальный чек автоматически.')] }] },
      { type: 'step', attrs: { id: newId() }, content: [p('Откройте настройки кассы')] },
    ],
  };
  const created = await createDraftArticle(staffCtx(f.l1), { summary: 'Как поставить приложение на кассу.', locale: 'ru', title: 'Установка кассы', audience: 'clients', moduleId, doc });
  const state = await solutionEditorState(staffCtx(f.l1), { number: created.number });
  const outcome = await publishSolution(staffCtx(f.care), { number: created.number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, confirmFindings: true });
  expect(outcome.status, JSON.stringify(outcome)).toBe('published');
  await runIndexJob(INDEX, { articleId: created.articleId });

  const read = await readPublishedSolution(await clientCtx(f.aUser), { number: created.number, locale: 'ru' });
  expect(read!.doc.blocks.map((block) => block.type)).toEqual(['paragraph', 'tabs', 'columns', 'step']);
  const copy = (await pools.root.query(`select body_text from hdk_published where article_id = $1`, [created.articleId])).rows[0];
  for (const piece of ['Android', 'AppGallery', 'фискальный чек']) expect(copy.body_text).toContain(piece);

  const found = await searchKb((await clientCtx(f.aUser)).actor, { text: 'Huawei AppGallery', locale: 'ru' });
  expect(found.articles.map((a) => a.number)).toContain(created.number);
  const second = await searchKb((await clientCtx(f.aUser)).actor, { text: 'фискальный чек автоматически', locale: 'ru' });
  expect(second.articles.map((a) => a.number)).toContain(created.number);
});

test('сервер отклоняет вложенные вкладки и вкладку без названия', async () => {
  const bad = (blocks: unknown[]) =>
    createDraftArticle(staffCtx(f.l1), { summary: 'Коротко.', locale: 'ru', title: 'Плохой документ', audience: 'clients', moduleId, doc: { version: 1, blocks } });
  const inner = { type: 'tabs', attrs: { id: newId() }, content: [tab('A', p('a')), tab('B', p('b'))] };
  await expect(bad([{ type: 'tabs', attrs: { id: newId() }, content: [tab('A', inner), tab('B', p('b'))] }])).rejects.toBeTruthy();
  await expect(bad([{ type: 'tabs', attrs: { id: newId() }, content: [{ type: 'tab', attrs: { id: newId() }, content: [p('без названия')] }, tab('B', p('b'))] }])).rejects.toBeTruthy();
  await expect(bad([{ type: 'columns', attrs: { id: newId() }, content: [{ type: 'column', content: [p('одна')] }] }])).rejects.toBeTruthy();
});

test('открытая копия статьи с вкладками собирается в базе тем же текстом, что в портале (триггер копии её принимает)', async () => {
  const doc = {
    version: 1,
    blocks: [...READY.blocks, { type: 'tabs', attrs: { id: newId() }, content: [tab('Windows', p('Запустите установщик.')), tab('Android', p('Скачайте из магазина.'))] }],
  };
  const d = await article(await readerStaff(), { title: 'Открытая касса', doc: doc as never });
  const copy = (await pools.root.query(`select body_text from hdk_published where article_id = $1 and audience = 'public'`, [d.articleId])).rows[0];
  expect(copy?.body_text).toContain('Windows\nЗапустите установщик.\nAndroid\nСкачайте из магазина.');
});
