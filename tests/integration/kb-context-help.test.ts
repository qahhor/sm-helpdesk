import { afterEach, beforeEach, expect, test } from 'vitest';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { clientContextHelp, getContextLinks, setContextLinks } from '@/modules/hdk/api/context-help';
import { staffCtx } from './helpers/auth';
import { asActor, clientA, pools } from './helpers/db';
import { member } from './helpers/kb-flow';
import { article, readerStaff, translate, type ReaderStaff } from './helpers/kb-reader';

let staff: ReaderStaff;
const orders = { moduleCode: 'orders', screenCode: null, position: 1 };
const screen = { ...orders, screenCode: 'new' };
const reader = { actor: clientA };

beforeEach(async () => {
  setJobQueueForTests(new MemoryJobQueue());
  staff = await readerStaff();
  await pools.root.query(`insert into hdr_product_modules (code, name, screens)
    values ('orders', '{"ru":"Заказы","en":"Orders"}', '[{"code":"new","name":{"ru":"Новый заказ","en":"New order"}}]')`);
});
afterEach(() => setJobQueueForTests(null));

test('две формы не перезаписывают привязки друг друга, повтор сохранённого запроса безопасен', async () => {
  const { number } = await article(staff, { title: 'Совместная правка', space: 'clients', audience: 'clients' });
  const editor = staffCtx(staff.admin);
  const other = staffCtx(await member('agent_l2', 2, ['clients']));
  const change = { number, expectedLinks: [], links: [screen] };
  await setContextLinks(editor, change);
  await setContextLinks(editor, change);
  await expect(setContextLinks(other, { number, expectedLinks: [], links: [orders] })).rejects.toMatchObject({ code: 'conflict' });
  expect((await getContextLinks(other, { number, locale: 'ru' })).links).toEqual([screen]);
  await setContextLinks(other, { number, expectedLinks: [screen], links: [orders, screen] });
  await setContextLinks(other, { number, expectedLinks: [screen, orders], links: [] });
  expect((await getContextLinks(other, { number, locale: 'ru' })).links).toEqual([]);
});

test('экран, модуль и популярные образуют одну выдачу без повторов с доступным переводом', async () => {
  const editor = staffCtx(staff.admin);
  const first = await article(staff, { title: 'Первый шаг' });
  const second = await article(staff, { title: 'Второй шаг', space: 'clients', audience: 'clients' });
  const moduleArticle = await article(staff, { title: 'Обзор модуля' });
  const popular = await article(staff, { title: 'Частый вопрос' });
  const internal = await article(staff, { title: 'Закрытый заголовок', space: 'internal', audience: 'internal' });
  const draft = await article(staff, { title: 'Заголовок черновика', publish: false });
  const hiddenType = await article(staff, { title: 'Скрытый фрагмент', space: 'clients', audience: 'clients', type: 'ai_fragment' });
  await translate(staff, first, 'uz', 'Birinchi qadam');
  await setContextLinks(editor, { number: second.number, expectedLinks: [], links: [{ ...screen, position: 20 }] });
  await setContextLinks(editor, { number: first.number, expectedLinks: [], links: [{ ...screen, position: 10 }, { ...orders, position: 8 }] });
  await setContextLinks(editor, { number: moduleArticle.number, expectedLinks: [], links: [orders] });
  for (const item of [internal, hiddenType]) await setContextLinks(editor, { number: item.number, expectedLinks: [], links: [screen] });
  await pools.root.query('update hdk_articles set helped_count = 15 where number = any($1::bigint[])', [[popular.number, internal.number, draft.number, hiddenType.number]]);
  // Читатель uz: у первой статьи свой перевод, у второй запасной ru (для en с решения 0513 первым идёт ru).
  const items = await clientContextHelp(reader, { locale: 'uz', module: 'orders', form: 'new' });
  expect(items.map(({ number, group }) => [number, group])).toEqual([
    [first.number, 'screen'], [second.number, 'screen'], [moduleArticle.number, 'module'], [popular.number, 'popular'],
  ]);
  expect(items[0]).toMatchObject({ title: 'Birinchi qadam', locale: 'uz' });
  expect(items[1]).toMatchObject({ title: 'Второй шаг', locale: 'ru' });
  expect(JSON.stringify(items)).not.toMatch(/Закрытый заголовок|Заголовок черновика|Скрытый фрагмент/);
  const other = await clientContextHelp(reader, { locale: 'ru', module: 'orders', form: 'unknown' });
  expect(other.slice(0, 3).map(({ number, group }) => [number, group])).toEqual([[moduleArticle.number, 'module'], [first.number, 'module'], [popular.number, 'popular']]);
  const noHints = await clientContextHelp(reader, { locale: 'ru' });
  expect(noHints[0]).toMatchObject({ number: popular.number, group: 'popular' });
  expect(noHints.every(({ group }) => group === 'popular')).toBe(true);
  const visible = await asActor(pools.app, clientA, (c) => c.query('select distinct article_id from hdk_context_links'));
  expect(visible.rows.map((row) => row.article_id).sort()).toEqual([first.articleId, second.articleId, moduleArticle.articleId].sort());
});

test('редактор выбирает активный модуль и его экран, отказ сохраняет прежние привязки', async () => {
  const a = await article(staff, { title: 'Создание заказа', space: 'clients', audience: 'clients' });
  const editor = staffCtx(staff.admin);
  await setContextLinks(editor, { number: a.number, expectedLinks: [], links: [screen] });
  const state = await getContextLinks(editor, { number: a.number, locale: 'en' });
  expect(state.modules).toContainEqual({ code: 'orders', name: 'Orders', screens: [{ code: 'new', name: 'New order' }] });
  expect(state.links).toEqual([screen]);
  const viewer = staffCtx(await member('product', 1, ['clients']));
  await expect(setContextLinks(viewer, { number: a.number, expectedLinks: [screen], links: [] })).rejects.toMatchObject({ code: 'forbidden' });
  const draft = await article(staff, { title: 'Будущая инструкция', publish: false });
  await expect(setContextLinks(editor, { number: draft.number, expectedLinks: [], links: [orders] })).rejects.toMatchObject({ code: 'not_ready' });
  await expect(asActor(pools.app, clientA, (db) => db.query(
    "insert into hdk_context_links (article_id,module_code,position) values ($1,'orders',1)", [a.articleId],
  ))).rejects.toThrow(/row-level security/);
  for (const links of [[{ ...screen, screenCode: 'missing' }], [{ ...orders, moduleCode: 'missing' }], [orders, orders], [{ ...screen, position: -1 }]]) {
    await expect(setContextLinks(editor, { number: a.number, expectedLinks: [screen], links })).rejects.toMatchObject({ code: 'invalid_input' });
  }
  expect((await getContextLinks(editor, { number: a.number, locale: 'ru' })).links).toEqual([screen]);
  await setContextLinks(editor, { number: a.number, expectedLinks: [screen], links: [] });
  expect((await getContextLinks(editor, { number: a.number, locale: 'ru' })).links).toEqual([]);
});

test('HDK2 К26: смена связей статьи с экранами пишется в журнал, повтор без изменений не пишет', async () => {
  const { number } = await article(staff, { title: 'Связи в журнале', space: 'clients', audience: 'clients' });
  const editor = staffCtx(staff.admin);
  await setContextLinks(editor, { number, expectedLinks: [], links: [screen] });
  await setContextLinks(editor, { number, expectedLinks: [], links: [screen] });
  await setContextLinks(editor, { number, expectedLinks: [screen], links: [orders] });
  const rows = await pools.root.query(`select actor_id, diff from hdc_audit_log where action = 'kb.context_links_changed' order by created_on`);
  expect(rows.rows).toEqual([
    { actor_id: staff.admin.userId, diff: { number, from: [], to: ['orders/new'] } },
    { actor_id: staff.admin.userId, diff: { number, from: ['orders/new'], to: ['orders'] } },
  ]);
});
