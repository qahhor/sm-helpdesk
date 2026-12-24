import { beforeEach, expect, test } from 'vitest';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { solutionEditorState } from '@/modules/hdk/api/editor';
import { listKbArticles, listKbArticlesPage, visibleSections } from '@/modules/hdk/api/kb-list';
import { KB_LIST_LIMIT } from '@/modules/hdk/api/constants';
import { publishSolution } from '@/modules/hdk/api/publish';
import { saveSection } from '@/modules/hdk/api/spaces';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { staffCtx, staffWithRole } from './helpers/auth';
import { rootWithoutTriggers } from './helpers/agent';
import { pools } from './helpers/db';
import { countTx } from './helpers/tx';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Веха K1, задача 9 (ТЗ 18.9 "Список статей", строки 4518-4532; SK1, шаг 1; решение 18 плана K1): список /agent/kb.
// Статьи всех видимых сотруднику пространств с хлебными крошками "пространство > раздел", фильтры пространство,
// раздел, вид, язык, владелец и поиск по заголовку; разделы всех видимых пространств одной транзакцией
// (visibleSections, долг 0193, пункт 12). Видимость решает база (RLS по уровню в пространстве).

let f: Fixture;
let moduleId: string;
let serial = 0;
const newId = () => `kl${String(++serial).padStart(9, '0')}`;
const p = (text: string) => ({ type: 'paragraph' as const, attrs: { id: newId() }, content: [{ type: 'text' as const, text }] });
const step = (text: string) => ({ type: 'step' as const, attrs: { id: newId() }, content: [p(text)] });
const doc = () => ({ version: 1 as const, blocks: [p('Остаток не списывается при проведении'), step('Откройте раздел Склад')] });

beforeEach(async () => {
  f = await seedTwoOrgs();
  setJobQueueForTests(new MemoryJobQueue());
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ($1, '{"ru": "Склад"}') returning module_id`, [`kl-${Date.now()}-${Math.random()}`])).rows[0].module_id as string;
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["smartup.uz"]')`);
});

async function sections() {
  const admin = staffCtx(await staffWithRole('admin'));
  const orders = await saveSection(admin, { code: 'clients', parentId: null, names: { ru: 'Заказы', en: 'Orders' } });
  const returns = await saveSection(admin, { code: 'clients', parentId: orders.sectionId, names: { ru: 'Возвраты' } });
  const rules = await saveSection(admin, { code: 'internal', parentId: null, names: { ru: 'Правила смены' } });
  return { orders: orders.sectionId, returns: returns.sectionId, rules: rules.sectionId };
}

test('list shows articles of visible spaces only with breadcrumbs', async () => {
  const s = await sections();
  const author = staffCtx(f.l1);
  const returned = await createDraftArticle(author, { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Возврат не проводится', audience: 'clients', type: 'instruction', spaceCode: 'clients', sectionId: s.returns, templateId: 'default' });
  const inner = await createDraftArticle(author, { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Порядок пересменки', audience: 'internal', type: 'regulation', spaceCode: 'internal', sectionId: s.rules, templateId: 'default' });
  const loose = await createDraftArticle(author, { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Остаток не списывается', audience: 'clients', moduleId, doc: doc() });
  const list = await listKbArticles(author);
  expect(list.map((row) => row.number).sort()).toEqual([returned.number, inner.number, loose.number].sort());
  const row = list.find((r) => r.number === returned.number)!;
  expect(row).toMatchObject({ title: 'Возврат не проводится', type: 'instruction', space: { code: 'clients', names: { ru: 'Для клиентов' } }, sections: [{ ru: 'Заказы', en: 'Orders' }, { ru: 'Возвраты' }] });
  expect(row.languages).toEqual({ ru: 'draft', uz: 'none', en: 'none' });
  expect(list.find((r) => r.number === loose.number)).toMatchObject({ space: { code: 'clients' }, sections: [] });
  // Сотрудник без уровня во "Внутреннем" не видит ни его статей, ни его разделов.
  const blind = await staffWithRole('agent_l1');
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) select space_id, $1, 0 from hdk_spaces where code = 'internal'`, [blind.userId]);
  expect((await listKbArticles(staffCtx(blind))).map((r) => r.number).sort()).toEqual([returned.number, loose.number].sort());
  expect(await listKbArticles(staffCtx(blind), { q: '#' + inner.number, state: 'draft' })).toEqual([]);
  expect((await listKbArticles(author, { q: 'проводится   ВОЗВРАТ', state: 'draft' })).map((r) => r.number)).toEqual([returned.number]);
  expect((await listKbArticles(author, { q: '#' + inner.number })).map((r) => r.number)).toEqual([inner.number]);
  expect((await listKbArticles(author, { q: String(loose.number) })).map((r) => r.number)).toEqual([loose.number]);
  const spaces = await visibleSections(staffCtx(blind));
  expect(spaces.map((space) => space.code)).toEqual(['help', 'clients']);
  // Польза: доля "помогло" среди исходов; без исходов пусто.
  await pools.root.query(`update hdk_articles set helped_count = 3, not_helped_count = 1 where article_id = $1`, [loose.articleId]);
  expect((await listKbArticles(author, { q: 'остаток' })).map((r) => [r.number, r.helpedPercent])).toEqual([[loose.number, 75]]);
  expect(row.helpedPercent).toBeNull();
});

test('filters by space, section, type, language and owner', async () => {
  const s = await sections();
  const l1 = staffCtx(f.l1);
  const l2 = await staffWithRole('agent_l2');
  const a = await createDraftArticle(l1, { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Возврат не проводится', audience: 'clients', type: 'instruction', spaceCode: 'clients', sectionId: s.returns, templateId: 'default' });
  const b = await createDraftArticle(l1, { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Заказ не сохраняется', audience: 'clients', type: 'faq', spaceCode: 'clients', sectionId: s.orders, templateId: 'default' });
  const c = await createDraftArticle(staffCtx(l2), { summary: 'Ответ в одном предложении.', locale: 'en', title: 'Shift handover', audience: 'internal', type: 'regulation', spaceCode: 'internal', templateId: 'default' });
  const d = await createDraftArticle(staffCtx(l2), { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Остаток не списывается', audience: 'clients', moduleId, doc: doc() });
  // Опубликованная статья: язык с опубликованной версией.
  const state = await solutionEditorState(l1, { number: d.number });
  expect((await publishSolution(staffCtx(l2), { number: d.number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, confirmFindings: false })).status).toBe('published');
  const numbers = async (filter: Record<string, unknown>) => (await listKbArticles(l1, filter)).map((row) => row.number).sort((x, y) => x - y);
  expect(await numbers({ spaceCode: 'internal' })).toEqual([c.number]);
  // Раздел вместе с вложенными разделами.
  expect(await numbers({ spaceCode: 'clients', sectionId: s.orders })).toEqual([a.number, b.number]);
  expect(await numbers({ spaceCode: 'clients', sectionId: s.returns })).toEqual([a.number]);
  expect(await numbers({ type: 'faq' })).toEqual([b.number]);
  expect(await numbers({ locale: 'en' })).toEqual([c.number]);
  expect(await numbers({ ownerId: l2.userId })).toEqual([c.number, d.number]);
  expect(await numbers({ q: 'НЕ ПРОВОДИТСЯ' })).toEqual([a.number]);
  expect(await numbers({ spaceCode: 'nosuchspace' })).toEqual([]);
  expect((await listKbArticles(l1, { ownerId: l2.userId })).find((row) => row.number === d.number)!.languages).toEqual({ ru: 'published', uz: 'none', en: 'none' });
  // Лишний ключ и неверный вид отклоняются схемой.
  await expect(listKbArticles(l1, { type: 'video' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(listKbArticles(l1, { orgId: f.orgA.orgId })).rejects.toMatchObject({ code: 'invalid_input' });
  // Раздел чужого пространства при создании статьи: неверный ввод.
  await expect(createDraftArticle(l1, { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'X', audience: 'clients', spaceCode: 'clients', sectionId: s.rules, doc: doc() })).rejects.toMatchObject({ code: 'invalid_input' });
});

test('visibleSections runs one query for all spaces', async () => {
  const s = await sections();
  const admin = staffCtx(await staffWithRole('admin'));
  const counted = await countTx(() => visibleSections(admin));
  expect(counted.app).toBe(1);
  expect(counted.nested).toEqual([]);
  const byCode = Object.fromEntries(counted.result.map((space) => [space.code, space]));
  expect(Object.keys(byCode)).toEqual(['help', 'clients', 'internal']);
  expect(byCode.clients!.sections.map((section) => [section.sectionId, section.depth, section.names.ru])).toEqual([
    [s.orders, 1, 'Заказы'],
    [s.returns, 2, 'Возвраты'],
  ]);
  expect(byCode.internal!.sections.map((section) => section.sectionId)).toEqual([s.rules]);
  expect(byCode.help!.sections).toEqual([]);
  expect(byCode.clients).toMatchObject({ level: 5, maxAudience: 'clients', names: { ru: 'Для клиентов' } });
});

test('HDK2 У15: список статей листается по курсору, вторая страница продолжает первую без повторов', async () => {
  const author = staffCtx(f.l1);
  // 201 статья с одним временем изменения: порядок держит номер.
  await rootWithoutTriggers(
    `insert into hdk_articles (original_locale, audience, space_id) select 'ru', 'clients', s.space_id from generate_series(1, 201), hdk_spaces s where s.code = 'clients'`,
  );
  const first = await listKbArticlesPage(author, {});
  expect(first.rows).toHaveLength(KB_LIST_LIMIT);
  expect(first.next).toEqual(expect.any(String));
  const second = await listKbArticlesPage(author, { after: first.next });
  const numbers = [...first.rows, ...second.rows].map((row) => row.number);
  expect(new Set(numbers).size).toBe(numbers.length);
  expect(numbers.length).toBe((await listKbArticles(author)).length + second.rows.length);
  expect(second.next).toBeNull();
  await expect(listKbArticlesPage(author, { after: 'чужой курсор' })).rejects.toMatchObject({ code: 'invalid_input' });
});
