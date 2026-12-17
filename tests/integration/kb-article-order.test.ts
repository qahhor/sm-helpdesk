import { afterEach, beforeEach, expect, test } from 'vitest';
import type { ClientActor } from '@/db/with-actor';
import { bulkMove } from '@/modules/hdk/api/bulk';
import { saveSolutionMeta } from '@/modules/hdk/api/editor';
import { publicArticlePage, publicSection } from '@/modules/hdk/api/public';
import { clientHelpArticle, clientHelpSection } from '@/modules/hdk/api/reader';
import { moveArticle, saveSection, sectionArticles } from '@/modules/hdk/api/spaces';
import { exportSource } from '@/modules/hdk/api/export-source';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import type { ClientContext } from '@/modules/hdu/api/orgs';
import { staffCtx } from './helpers/auth';
import { asActor, clientA, pools } from './helpers/db';
import { audit, member } from './helpers/kb-flow';
import { article, type ReaderStaff, readerStaff, section, translate } from './helpers/kb-reader';

// KB-33, остаток (план docs/archive/plans/KB33.md, решение 0315): ручной порядок статей в разделе. Порядок хранит статья
// (section_position) и каскадом копия для читателей; переставляет только управляющий пространством (уровень 5), это
// проверяют и слой api, и база. Новая и перенесённая статья встают в конец раздела на любом пути записи. До первой
// перестановки порядок прежний: равные позиции, затем заголовок и номер.

const client = { actor: clientA } as ClientContext;
let staff: ReaderStaff;

beforeEach(async () => {
  setJobQueueForTests(new MemoryJobQueue());
  staff = await readerStaff();
});
afterEach(() => setJobQueueForTests(null));

const positions = (sectionId: string) =>
  pools.root
    .query(`select number::int as number, section_position as position from hdk_articles where section_id = $1 order by section_position, number`, [sectionId])
    .then((r) => r.rows as { number: number; position: number }[]);
const titles = (cards: readonly { title: string }[]) => cards.map((card) => card.title);
const copyPositions = (articleId: string) =>
  pools.root.query(`select locale, section_position as position from hdk_published where article_id = $1 order by locale`, [articleId]).then((r) => r.rows);
/** Страница читателя по номеру: адрес без slug отвечает "перенесено" на действующий, по нему и читаем. */
async function follow<T extends { kind: string }>(load: (ref: string) => Promise<T | { kind: 'moved'; to: string } | null>, number: number) {
  const first = await load(String(number));
  const page = first?.kind === 'moved' ? await load((first as { to: string }).to.split('/').at(-1)!) : first;
  return page as T | null;
}
const stamp = (articleId: string) => pools.root.query(`select modified_on::text as m, modified_by as b from hdk_articles where article_id = $1`, [articleId]).then((r) => r.rows[0]);

/** Раздел "Для клиентов" и три опубликованные статьи в нём, созданные в порядке "В", "А", "Б". */
async function clientSection() {
  const s = await section(staff, 'clients', { ru: 'Касса' });
  const v = await article(staff, { title: 'В: смена кассира', space: 'clients', audience: 'clients', sectionId: s.sectionId });
  const a = await article(staff, { title: 'А: открытие смены', space: 'clients', audience: 'clients', sectionId: s.sectionId });
  const b = await article(staff, { title: 'Б: закрытие смены', space: 'clients', audience: 'clients', sectionId: s.sectionId });
  return { s, a, b, v };
}

test('new articles go to the end of their section in creation order', async () => {
  const { s, a, b, v } = await clientSection();
  expect(await positions(s.sectionId)).toEqual([
    { number: v.number, position: 0 },
    { number: a.number, position: 1 },
    { number: b.number, position: 2 },
  ]);
  // Черновик тоже встаёт в конец: позиция у статьи, а не у копии.
  const draft = await article(staff, { title: 'Г: черновик', space: 'clients', audience: 'clients', sectionId: s.sectionId, publish: false });
  expect((await positions(s.sectionId)).at(-1)).toEqual({ number: draft.number, position: 3 });
  // Копия повторяет позицию статьи.
  expect(await copyPositions(a.articleId)).toEqual([{ locale: 'ru', position: 1 }]);
  // Читатель видит статьи раздела в этом порядке.
  const found = await follow((ref) => clientHelpSection(client, { ref, locale: 'ru' }), s.number);
  expect(found?.kind === 'section' && titles(found.articles)).toEqual(['В: смена кассира', 'А: открытие смены', 'Б: закрытие смены']);
});

test('until the first move the order is by title; the first move numbers the section in screen order', async () => {
  const { s, a, b, v } = await clientSection();
  // Прежние данные: у всех статей позиция 0 (миграция 0301 не переписывает существующие строки).
  await pools.root.query(`update hdk_articles set section_position = 0 where section_id = $1`, [s.sectionId]);
  const manager = staffCtx(staff.admin);
  const list = await sectionArticles(manager, { code: 'clients', number: s.number, locale: 'ru' });
  expect(list?.articles.map((item) => item.number)).toEqual([a.number, b.number, v.number]);
  expect(list?.articles.every((item) => item.published)).toBe(true);
  const read = () => follow((ref) => clientHelpSection(client, { ref, locale: 'ru' }), s.number);
  const before = await read();
  expect(before?.kind === 'section' && titles(before.articles)).toEqual(['А: открытие смены', 'Б: закрытие смены', 'В: смена кассира']);

  await moveArticle(manager, { number: v.number, direction: 'up', locale: 'ru' });
  expect(await positions(s.sectionId)).toEqual([
    { number: a.number, position: 0 },
    { number: v.number, position: 1 },
    { number: b.number, position: 2 },
  ]);
  const after = await read();
  expect(after?.kind === 'section' && titles(after.articles)).toEqual(['А: открытие смены', 'В: смена кассира', 'Б: закрытие смены']);
  // "Ещё в разделе" у статьи "Б" в том же порядке.
  const more = await follow((ref) => clientHelpArticle(client, { ref, locale: 'ru' }), b.number);
  expect(more?.kind === 'article' && titles(more.more)).toEqual(['А: открытие смены', 'В: смена кассира']);
  // Выгрузка раздела в том же порядке.
  const exported = await exportSource(clientA as ClientActor, { target: 'section', targetNumber: s.number, locale: 'ru' });
  expect(exported?.model.articles.map((item) => item.title)).toEqual(['А: открытие смены', 'В: смена кассира', 'Б: закрытие смены']);
});

test('up and down: edge articles do not move; one audit row per move and none for a refusal', async () => {
  const { s, a, b, v } = await clientSection();
  const manager = staffCtx(staff.admin);
  // Первая выше и последняя ниже не двигаются, журнал не пишется.
  await moveArticle(manager, { number: v.number, direction: 'up' });
  await moveArticle(manager, { number: b.number, direction: 'down' });
  expect(await audit('kb.article_moved')).toEqual([]);
  await moveArticle(manager, { number: v.number, direction: 'down' });
  await moveArticle(manager, { number: b.number, direction: 'up' });
  expect((await positions(s.sectionId)).map((row) => row.number)).toEqual([a.number, b.number, v.number]);
  const rows = await audit('kb.article_moved');
  expect(rows.map((row) => row.diff)).toEqual([
    { number: v.number, sectionId: s.sectionId, direction: 'down' },
    { number: b.number, sectionId: s.sectionId, direction: 'up' },
  ]);
  expect(rows.map((row) => row.object_id)).toEqual([v.articleId, b.articleId]);
  expect(rows.every((row) => row.actor_id === staff.admin.userId)).toBe(true);

  // Публикующий (уровень 4) получает отказ от слоя api, журнал не пишется.
  await expect(moveArticle(staffCtx(staff.publisher), { number: a.number, direction: 'down' })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(sectionArticles(staffCtx(staff.publisher), { code: 'clients', number: s.number })).rejects.toMatchObject({ code: 'forbidden' });
  // Статьи без раздела и чужой номер: не найдено. Неверный ввод: отказ схемы.
  const loose = await article(staff, { title: 'Без раздела', space: 'clients', audience: 'clients' });
  await expect(moveArticle(manager, { number: loose.number, direction: 'up' })).rejects.toMatchObject({ code: 'not_found' });
  await expect(moveArticle(manager, { number: 999_999_999, direction: 'up' })).rejects.toMatchObject({ code: 'not_found' });
  await expect(moveArticle(manager, { number: a.number, direction: 'left' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(moveArticle(manager, { number: a.number, direction: 'up', sectionPosition: 0 })).rejects.toMatchObject({ code: 'invalid_input' });
  expect(await audit('kb.article_moved')).toHaveLength(2);
  expect((await positions(s.sectionId)).map((row) => row.number)).toEqual([a.number, b.number, v.number]);
});

test('the database refuses a direct position write below level 5 and accepts it from the manager', async () => {
  const { s, a } = await clientSection();
  // Автор (уровень 2) может менять статью, но не её место в разделе.
  await expect(asActor(pools.app, staff.author.actor, (c) => c.query(`update hdk_articles set section_position = 9 where article_id = $1`, [a.articleId]))).rejects.toMatchObject({
    code: '42501',
  });
  await expect(asActor(pools.app, staff.publisher.actor, (c) => c.query(`update hdk_articles set section_position = 9 where article_id = $1`, [a.articleId]))).rejects.toMatchObject({
    code: '42501',
  });
  // Позицию копии напрямую не пишет никто из приложения: она идёт каскадом от статьи.
  await expect(asActor(pools.app, staff.admin.actor, (c) => c.query(`update hdk_published set section_position = 9 where article_id = $1`, [a.articleId]))).rejects.toThrow();
  const manager = await member('agent_l2', 5, ['clients']);
  await asActor(pools.app, manager.actor, (c) => c.query(`update hdk_articles set section_position = 9 where article_id = $1`, [a.articleId]));
  expect((await positions(s.sectionId)).at(-1)).toEqual({ number: a.number, position: 9 });
  expect(await copyPositions(a.articleId)).toEqual([{ locale: 'ru', position: 9 }]);
  // Помощник подсчёта позиции закрыт для приложения: число статей раздела не читается в обход политик.
  const helpers = await pools.root.query(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and p.proname like 'kb_article_end%'`);
  for (const { proname } of helpers.rows as { proname: string }[])
    await expect(asActor(pools.app, staff.admin.actor, (c) => c.query(`select app.${proname}($1::uuid, $2::uuid)`, [s.sectionId, s.sectionId]))).rejects.toThrow(/permission denied/);
});

test('a moved article goes to the end of the target section: editor, bulk move, audience toggle', async () => {
  const { s: target } = await clientSection();
  const other = await section(staff, 'clients', { ru: 'Склад' });
  const one = await article(staff, { title: 'А: из склада', space: 'clients', audience: 'clients', sectionId: other.sectionId });
  const two = await article(staff, { title: 'Б: из склада', space: 'clients', audience: 'clients', sectionId: other.sectionId });
  // Редактор: перенос в раздел "Касса" ставит статью последней (позиция 3 после трёх статей раздела).
  await saveSolutionMeta(staffCtx(staff.publisher), { number: two.number, moduleId: staff.moduleId, audience: 'clients', spaceCode: 'clients', sectionId: target.sectionId });
  expect((await positions(target.sectionId)).at(-1)).toEqual({ number: two.number, position: 3 });
  expect(await copyPositions(two.articleId)).toEqual([{ locale: 'ru', position: 3 }]);
  // Массовый перенос.
  expect(await bulkMove(staffCtx(staff.publisher), { numbers: [one.number], spaceCode: 'clients', sectionId: target.sectionId })).toEqual({ done: [one.number], refused: [] });
  expect((await positions(target.sectionId)).at(-1)).toEqual({ number: one.number, position: 4 });
  // Снятие раздела: позиция 0, раздел назначения не меняется.
  await saveSolutionMeta(staffCtx(staff.publisher), { number: one.number, moduleId: staff.moduleId, audience: 'clients', spaceCode: 'clients', sectionId: null });
  expect((await pools.root.query(`select section_position from hdk_articles where article_id = $1`, [one.articleId])).rows[0].section_position).toBe(0);

  // Переключатель "только через сотрудника": статья раздела модуля "Для клиентов" уходит в раздел того же модуля во
  // "Внутреннем" (триггер t_hdk_articles_assign_space) и встаёт там последней.
  const clientsModule = await saveSection(staffCtx(staff.admin), { code: 'clients', parentId: null, moduleId: staff.moduleId, names: { ru: 'Модуль склад' } });
  const internalModule = await saveSection(staffCtx(staff.admin), { code: 'internal', parentId: null, moduleId: staff.moduleId, names: { ru: 'Модуль склад' } });
  const inner = await article(staff, { title: 'Памятка склада', space: 'internal', audience: 'internal', sectionId: internalModule.sectionId });
  const toggled = await article(staff, { title: 'Решение склада', space: 'clients', audience: 'clients', sectionId: clientsModule.sectionId });
  expect(await saveSolutionMeta(staffCtx(staff.publisher), { number: toggled.number, moduleId: staff.moduleId, audience: 'internal' })).toMatchObject({ spaceCode: 'internal' });
  expect(await positions(internalModule.sectionId)).toEqual([
    { number: inner.number, position: 0 },
    { number: toggled.number, position: 1 },
  ]);
});

test('a move keeps modified_on of the article; copies in every language get the position and keep their text', async () => {
  const s = await section(staff, 'help', { ru: 'Отчёты', uz: 'Hisobotlar' });
  const first = await article(staff, { title: 'Б: отчёт по складу', sectionId: s.sectionId });
  const second = await article(staff, { title: 'А: отчёт по кассе', sectionId: s.sectionId });
  await translate(staff, second, 'uz', 'Kassa hisoboti');
  await translate(staff, second, 'en', 'Cash report');
  const before = await stamp(second.articleId);
  const copiesBefore = await pools.root.query(`select locale, title, version_id, doc from hdk_published where article_id = $1 order by locale`, [second.articleId]);

  await moveArticle(staffCtx(staff.admin), { number: second.number, direction: 'up' });
  expect(await stamp(second.articleId)).toEqual(before);
  expect(await copyPositions(second.articleId)).toEqual([
    { locale: 'en', position: 0 },
    { locale: 'ru', position: 0 },
    { locale: 'uz', position: 0 },
  ]);
  expect(await copyPositions(first.articleId)).toEqual([{ locale: 'ru', position: 1 }]);
  expect((await pools.root.query(`select locale, title, version_id, doc from hdk_published where article_id = $1 order by locale`, [second.articleId])).rows).toEqual(copiesBefore.rows);
  // Посетитель видит новый порядок на каждом языке: на узбекском "А" показана своим переводом, "Б" русской копией.
  for (const locale of ['ru', 'uz', 'en'] as const) {
    const found = await follow((ref) => publicSection({ ref, locale }), s.number);
    expect(found?.kind === 'section' && found.articles.map((card) => card.number), locale).toEqual([second.number, first.number]);
  }
  const found = await follow((ref) => publicArticlePage({ ref, locale: 'ru' }), first.number);
  expect(found?.kind === 'article' && found.more.map((card) => card.number)).toEqual([second.number]);
});

test('equal positions keep the order by title and number for the visitor', async () => {
  const s = await section(staff, 'help', { ru: 'Равные' });
  const z = await article(staff, { title: 'Я: последняя по алфавиту', sectionId: s.sectionId });
  const y = await article(staff, { title: 'Б: вторая', sectionId: s.sectionId });
  const x = await article(staff, { title: 'А: первая', sectionId: s.sectionId });
  // Без перестановки: позиции 0, 1, 2 по созданию.
  const read = () => follow((ref) => publicSection({ ref, locale: 'ru' }), s.number);
  const created = await read();
  expect(created?.kind === 'section' && created.articles.map((card) => card.number)).toEqual([z.number, y.number, x.number]);
  // После массовых операций позиции могут совпасть: решает заголовок.
  await pools.root.query(`update hdk_articles set section_position = 4 where section_id = $1`, [s.sectionId]);
  const equal = await read();
  expect(equal?.kind === 'section' && equal.articles.map((card) => card.number)).toEqual([x.number, y.number, z.number]);
});
