import { beforeEach, expect, test } from 'vitest';
import type { Actor } from '@/db/with-actor';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { listSolutions, solutionEditorState } from '@/modules/hdk/api/editor';
import { publishSolution } from '@/modules/hdk/api/publish';
import { articleTags, deleteTag, listTags, saveTag, setArticleTags } from '@/modules/hdk/api/tags';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { staffCtx, staffWithRole } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';
import { withPublicAudience } from './isolation/seed-everything';

// Веха K0, задача 4 (KB-16; ТЗ 18.8, строка 4389; решение 0192): категории по модулям и теги. Клиент и посетитель видят
// тег только у видимой им опубликованной статьи (tag_ids копии для читателей), сотрудник по уровню в пространстве
// статьи. Создаёт тег автор (уровень 2), переименовывает и удаляет управляющий (уровень 5). Каждое изменение пишет
// журнал аудита той же транзакцией. Права проверяет и слой api, и база запросом напрямую.

let f: Fixture;
let moduleA: string;
let moduleB: string;

const p = (id: string, text: string) => ({ type: 'paragraph' as const, attrs: { id }, content: [{ type: 'text' as const, text }] });
const step = (id: string, text: string) => ({ type: 'step' as const, attrs: { id }, content: [p(`${id}p`, text)] });
const READY = { version: 1 as const, blocks: [p('pwhat00001', 'Остаток не списывается при проведении'), step('step000001', 'Откройте раздел Склад')] };
const PUBLIC = { type: 'public' } as const;

const rows = (actor: Actor, sql: string, params: unknown[] = []) => asActor(pools.app, actor, (c) => c.query(sql, params)).then((r) => r.rows);
const audit = (action: string) => pools.root.query(`select actor_id, object_id, diff from hdc_audit_log where action = $1 order by created_on`, [action]).then((r) => r.rows);
const spaceId = async (code: string) => (await pools.root.query(`select space_id from hdk_spaces where code = $1`, [code])).rows[0].space_id as string;

beforeEach(async () => {
  f = await seedTwoOrgs();
  setJobQueueForTests(new MemoryJobQueue());
  const addModule = (code: string, name: string) =>
    pools.root.query(`insert into hdr_product_modules (code, name) values ($1, $2) returning module_id`, [`${code}-${Date.now()}`, { ru: name }]).then((r) => r.rows[0].module_id as string);
  moduleA = await addModule('warehouse', 'Склад');
  moduleB = await addModule('orders', 'Заказы');
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["smartup.uz"]')`);
});

async function draft(title: string, opts: { audience?: 'clients' | 'internal'; moduleId?: string } = {}) {
  return createDraftArticle(staffCtx(f.l1), { summary: 'Ответ в одном предложении.', locale: 'ru', title, audience: opts.audience ?? 'clients', moduleId: opts.moduleId ?? moduleA, doc: READY });
}

async function publish(number: number) {
  const state = await solutionEditorState(staffCtx(f.l1), { number });
  if (!state) throw new Error('нет решения');
  const l2 = staffCtx(await staffWithRole('agent_l2'));
  expect(await publishSolution(l2, { number, locale: 'ru', versionId: state.current.versionId, revision: state.current.revision, confirmFindings: false })).toMatchObject({
    status: 'published',
  });
}

const clientTags = (actor: Actor) => rows(actor, `select tag_id from hdk_tags order by tag_id`).then((list) => list.map((r) => r.tag_id as string));

test('tag of an internal article is invisible to client and public', async () => {
  const author = staffCtx(f.l1);
  const inner = await draft('Внутренняя проверка склада', { audience: 'internal' });
  const open = await draft('Остаток не списывается');
  const secret = await saveTag(author, { name: { ru: 'Банк: сверка' } });
  const shared = await saveTag(author, { name: { ru: 'Склад', uz: 'Ombor', en: 'Warehouse' } });
  await setArticleTags(author, { number: inner.number, tagIds: [secret.tagId, shared.tagId] });
  await setArticleTags(author, { number: open.number, tagIds: [shared.tagId] });
  await publish(inner.number);
  await publish(open.number);
  // Копия для читателей помнит теги публикации.
  const copies = (await pools.root.query(`select article_id, tag_ids from hdk_published`)).rows;
  expect(Object.fromEntries(copies.map((r) => [r.article_id, [...r.tag_ids].sort()]))).toEqual({
    [inner.articleId]: [secret.tagId, shared.tagId].sort(),
    [open.articleId]: [shared.tagId],
  });
  // Клиент любой организации и посетитель видят только тег опубликованной статьи для клиентов; связей не видят.
  for (const actor of [f.aUser.actor, f.bAdmin.actor]) {
    expect(await clientTags(actor)).toEqual([shared.tagId]);
    expect(await rows(actor, `select 1 from hdk_article_tags`)).toEqual([]);
  }
  // Посетитель видит тег только у публичной статьи: публичных статей нет.
  expect(await clientTags(PUBLIC)).toEqual([]);
  // Аудиторию копии меняет статья каскадом; в K0 публичную статью ставит только суперпользователь в обход запрета базы
  // (решения 0190 и 0199).
  await withPublicAudience(`update hdk_articles set audience = 'public' where article_id = $1`, [open.articleId]);
  expect(await clientTags(PUBLIC)).toEqual([shared.tagId]);
  expect(await rows(PUBLIC, `select 1 from hdk_article_tags`)).toEqual([]);
  // Сотрудник с уровнем 0 во "Внутреннем" не видит тега, который есть только у внутренней статьи, и её связей.
  const l1 = await staffWithRole('agent_l1');
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, 0)`, [await spaceId('internal'), l1.userId]);
  expect((await listTags(staffCtx(l1))).map((t) => t.tagId)).toEqual([shared.tagId]);
  expect(await rows(l1.actor, `select article_id from hdk_article_tags`)).toEqual([{ article_id: open.articleId }]);
  expect((await listTags(author)).map((t) => [t.name.ru, t.articles])).toEqual([
    ['Банк: сверка', 1],
    ['Склад', 2],
  ]);
});

test('tag appears to client only after publication', async () => {
  const author = staffCtx(f.l1);
  const d = await draft('Остаток не списывается');
  const tag = await saveTag(author, { name: { ru: 'Проведение' } });
  // Новый тег без статей: клиенту не виден.
  expect(await clientTags(f.aUser.actor)).toEqual([]);
  await setArticleTags(author, { number: d.number, tagIds: [tag.tagId] });
  expect(await articleTags(author, { number: d.number })).toEqual([tag.tagId]);
  expect(await clientTags(f.aUser.actor)).toEqual([]);
  await publish(d.number);
  expect(await clientTags(f.aUser.actor)).toEqual([tag.tagId]);
  // Тег, добавленный автором к опубликованной статье, читатели видят после следующей публикации.
  const later = await saveTag(author, { name: { ru: 'Остатки' } });
  await setArticleTags(author, { number: d.number, tagIds: [tag.tagId, later.tagId] });
  expect(await clientTags(f.aUser.actor)).toEqual([tag.tagId]);
  // Публикующий меняет теги опубликованной статьи сразу и в копии: снятый тег читатели больше не видят.
  const l2 = staffCtx(await staffWithRole('agent_l2'));
  await setArticleTags(l2, { number: d.number, tagIds: [later.tagId] });
  expect(await clientTags(f.aUser.actor)).toEqual([later.tagId]);
  expect((await audit('kb.article_tagged')).map((r) => r.diff)).toEqual([
    { number: d.number, added: [tag.tagId], removed: [], published: false },
    { number: d.number, added: [later.tagId], removed: [], published: false },
    { number: d.number, added: [], removed: [tag.tagId], published: true },
  ]);
});

test('author tags an article, reader is refused', async () => {
  const author = staffCtx(f.l1);
  const d = await draft('Остаток не списывается');
  const tag = await saveTag(author, { name: { ru: 'Склад' } });
  expect((await audit('kb.tag_saved')).map((r) => [r.actor_id, r.object_id, r.diff])).toEqual([[f.l1.userId, tag.tagId, { name: { ru: 'Склад' }, created: true }]]);
  await setArticleTags(author, { number: d.number, tagIds: [tag.tagId] });
  // Читатель (уровень 1; product с личным уровнем, по умолчанию с K2 он автор "Для клиентов", решение 0211): видит
  // теги, но не создаёт и не ставит.
  const reader = await staffWithRole('product');
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) select space_id, $1, 1 from hdk_spaces`, [reader.userId]);
  expect((await listTags(staffCtx(reader))).map((t) => t.tagId)).toEqual([tag.tagId]);
  await expect(saveTag(staffCtx(reader), { name: { ru: 'Новый' } })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(setArticleTags(staffCtx(reader), { number: d.number, tagIds: [] })).rejects.toMatchObject({ code: 'forbidden' });
  // И база напрямую.
  await expect(rows(reader.actor, `insert into hdk_tags (name) values ('{"ru": "Новый"}')`)).rejects.toThrow(/row-level security/);
  await expect(rows(reader.actor, `insert into hdk_article_tags (article_id, tag_id) values ($1, $2)`, [d.articleId, tag.tagId])).rejects.toThrow(/row-level security/);
  expect(await rows(reader.actor, `delete from hdk_article_tags returning 1`)).toEqual([]);
  // Клиент ничего не пишет.
  await expect(rows(f.aUser.actor, `insert into hdk_tags (name) values ('{"ru": "Клиент"}')`)).rejects.toThrow(/row-level security/);
  // Чужой или неизвестный тег, пустое название и повтор названия: ввод отклоняется.
  await expect(setArticleTags(author, { number: d.number, tagIds: ['019ac000-0000-7000-8000-00000000dead'] })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(saveTag(author, { name: { ru: '  ' } })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(saveTag(author, { name: { ru: 'склад' } })).rejects.toMatchObject({ code: 'conflict' });
  await expect(rows(f.l1.actor, `insert into hdk_tags (name) values ('{"uz": "Ombor"}')`)).rejects.toThrow(/hdk_tags_c1/);
  expect(await articleTags(author, { number: d.number })).toEqual([tag.tagId]);
});

test('rename and delete need level 5, with audit rows', async () => {
  const author = staffCtx(f.l1);
  const d = await draft('Остаток не списывается');
  const tag = await saveTag(author, { name: { ru: 'Склад' } });
  await setArticleTags(author, { number: d.number, tagIds: [tag.tagId] });
  await publish(d.number);
  // Публикующий (уровень 4) и автор не переименовывают и не удаляют ни слоем api, ни запросом в базу.
  for (const member of [f.l1, await staffWithRole('agent_l2')]) {
    await expect(saveTag(staffCtx(member), { tagId: tag.tagId, name: { ru: 'Склад и остатки' } })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(deleteTag(staffCtx(member), { tagId: tag.tagId })).rejects.toMatchObject({ code: 'forbidden' });
    expect(await rows(member.actor, `update hdk_tags set name = '{"ru": "Х"}' returning 1`)).toEqual([]);
    expect(await rows(member.actor, `delete from hdk_tags returning 1`)).toEqual([]);
  }
  // Управляющий пространства (личный уровень 5) переименовывает.
  const manager = await staffWithRole('agent_l2');
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, 5)`, [await spaceId('help'), manager.userId]);
  await saveTag(staffCtx(manager), { tagId: tag.tagId, name: { ru: 'Склад и остатки', en: 'Warehouse' } });
  expect((await listTags(author)).map((t) => t.name)).toEqual([{ ru: 'Склад и остатки', en: 'Warehouse' }]);
  // Администратор удаляет: связи уходят, клиент тега больше не видит.
  const admin = staffCtx(f.adminStaff);
  await deleteTag(admin, { tagId: tag.tagId });
  expect((await pools.root.query(`select 1 from hdk_article_tags`)).rowCount).toBe(0);
  expect(await clientTags(f.aUser.actor)).toEqual([]);
  await expect(deleteTag(admin, { tagId: tag.tagId })).rejects.toMatchObject({ code: 'not_found' });
  expect((await audit('kb.tag_saved')).map((r) => [r.actor_id, r.diff])).toEqual([
    [f.l1.userId, { name: { ru: 'Склад' }, created: true }],
    [manager.userId, { name: { ru: 'Склад и остатки', en: 'Warehouse' }, from: { ru: 'Склад' }, created: false }],
  ]);
  expect((await audit('kb.tag_deleted')).map((r) => [r.actor_id, r.object_id, r.diff])).toEqual([[f.adminStaff.userId, tag.tagId, { name: { ru: 'Склад и остатки', en: 'Warehouse' }, articles: 1 }]]);
});

test('list filter by module and by tag returns the expected solutions', async () => {
  const author = staffCtx(f.l1);
  const a = await draft('Склад: остаток', { moduleId: moduleA });
  const b = await draft('Заказы: остаток', { moduleId: moduleB });
  const c = await draft('Склад: проведение', { moduleId: moduleA, audience: 'internal' });
  const stock = await saveTag(author, { name: { ru: 'Остатки' } });
  const posting = await saveTag(author, { name: { ru: 'Проведение' } });
  await setArticleTags(author, { number: a.number, tagIds: [stock.tagId] });
  await setArticleTags(author, { number: b.number, tagIds: [stock.tagId] });
  await setArticleTags(author, { number: c.number, tagIds: [posting.tagId, stock.tagId] });
  const numbers = async (input: object) => (await listSolutions(author, input)).map((row) => row.number).sort((x, y) => x - y);
  expect(await numbers({ moduleId: moduleA })).toEqual([a.number, c.number]);
  expect(await numbers({ tagId: stock.tagId })).toEqual([a.number, b.number, c.number]);
  expect(await numbers({ tagId: posting.tagId })).toEqual([c.number]);
  expect(await numbers({ moduleId: moduleB, tagId: stock.tagId })).toEqual([b.number]);
  // Снятие тега убирает статью из фильтра.
  await setArticleTags(author, { number: c.number, tagIds: [posting.tagId] });
  expect(await numbers({ tagId: stock.tagId })).toEqual([a.number, b.number]);
  await expect(listSolutions(author, { tagId: 'not-a-uuid' })).rejects.toMatchObject({ code: 'invalid_input' });
});

// Волна W15, строка A1.3 (долг K0 B4; решение владельца в плане W15, пункт 3; решение 0224): название тега уникально
// среди всех тегов, и ответ "такой тег уже есть" выдавал бы тег статей закрытого пространства. Совпадение с видимым
// тегом по-прежнему конфликт (редактор ставит найденный тег); совпадение с невидимым: тот же ответ, что на любой
// отклонённый ввод, без причины.
test('a name taken by a tag of a closed space is refused without a reason', async () => {
  const author = staffCtx(f.l1);
  const inner = await draft('Внутренняя проверка склада', { audience: 'internal' });
  const hidden = await saveTag(author, { name: { ru: 'Ревизия' } });
  await setArticleTags(author, { number: inner.number, tagIds: [hidden.tagId] });
  const open = await saveTag(author, { name: { ru: 'Склад' } });
  // Сотрудник без доступа к "Внутреннему": тег "Ревизия" ему не виден.
  const outsider = await staffWithRole('agent_l2');
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, 0)`, [await spaceId('internal'), outsider.userId]);
  expect((await listTags(staffCtx(outsider))).map((t) => t.tagId)).toEqual([open.tagId]);
  const refused = await saveTag(staffCtx(outsider), { name: { ru: 'ревизия' } }).catch((e) => e);
  const invalid = await saveTag(staffCtx(outsider), { name: { ru: '  ' } }).catch((e) => e);
  expect({ code: refused.code, message: refused.message }).toEqual({ code: invalid.code, message: invalid.message });
  expect(refused.code).toBe('invalid_input');
  // Видимый тег с тем же названием: причина называется, как раньше.
  await expect(saveTag(staffCtx(outsider), { name: { ru: 'склад' } })).rejects.toMatchObject({ code: 'conflict' });
  // Переименование управляющим в название невидимого тега: тоже без причины.
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, 5)`, [await spaceId('clients'), outsider.userId]);
  await expect(saveTag(staffCtx(outsider), { tagId: open.tagId, name: { ru: 'Ревизия' } })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(saveTag(staffCtx(outsider), { tagId: open.tagId, name: { ru: 'СКЛАД' } })).resolves.toMatchObject({ created: false });
  // Тот, кто тег видит, получает конфликт.
  await expect(saveTag(author, { name: { ru: 'ревизия' } })).rejects.toMatchObject({ code: 'conflict' });
  expect((await pools.root.query(`select count(*)::int as n from hdk_tags`)).rows[0].n).toBe(2);
});
