import { readFileSync } from 'node:fs';
import { beforeEach, expect, test } from 'vitest';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { solutionEditorState } from '@/modules/hdk/api/editor';
import { deleteTemplate, listTemplates, saveTemplate, templateDetail } from '@/modules/hdk/api/templates';
import { collectBlockIds } from '@/modules/hdk/doc-schema';
import { articleTemplate, solutionTemplate } from '@/modules/hdk/template';
import { staffCtx, staffWithRole } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Веха K1, задача 5 (KB-31, UX-W-12; ТЗ 18.8, строка 4388; решение 0205): шаблоны статей по видам. Шаблоны общие для
// всех пространств: читает сотрудник с уровнем 1, пишет управляющий (уровень 5 хотя бы в одном пространстве). У каждого
// из пяти видов шаблон по умолчанию на трёх языках, его нельзя удалить. Права проверяют слой api и база.

let f: Fixture;

const TYPES = ['solution', 'instruction', 'faq', 'release_note', 'regulation'] as const;
const LOCALES = ['ru', 'uz', 'en'] as const;
const p = (id: string, text: string) => ({ type: 'paragraph' as const, attrs: { id }, content: [{ type: 'text' as const, text }] });
const audit = (action: string) => pools.root.query(`select actor_id, object_id, diff from hdc_audit_log where action = $1 order by created_on`, [action]).then((r) => r.rows);
let n = 0;
const newId = () => `new${String(++n).padStart(8, '0')}`;

beforeEach(async () => {
  f = await seedTwoOrgs();
});

test('default templates exist for five types in three languages', async () => {
  const list = await listTemplates(staffCtx(f.l1));
  const defaults = list.filter((row) => row.isDefault);
  expect(defaults.map((row) => `${row.type}:${row.locale}`).sort()).toEqual(TYPES.flatMap((type) => LOCALES.map((locale) => `${type}:${locale}`)).sort());
  // Названия это данные: русские совпадают с подписями видов.
  const ru = JSON.parse(readFileSync('messages/ru.json', 'utf8')).agent.kb.types as Record<string, string>;
  for (const row of defaults.filter((r) => r.locale === 'ru')) expect(row.name, row.type).toBe(ru[row.type]);
  // Фильтр по виду и языку для выбора в "Новой статье".
  expect((await listTemplates(staffCtx(f.l1), { type: 'faq', locale: 'uz' })).map((row) => row.name)).toEqual(['Savol va javob']);
  // Сотрудник без уровня ни в одном пространстве шаблонов не видит, и база тоже.
  const blind = await staffWithRole('product');
  await pools.root.query(`update hdk_space_members set level = 0 where role = 'product'`);
  expect(await listTemplates(staffCtx(blind))).toEqual([]);
  expect((await asActor(pools.app, blind.actor, (c) => c.query(`select 1 from hdk_templates`))).rows).toEqual([]);
});

test('new article from a template gets the template blocks with new ids', async () => {
  const [template] = await listTemplates(staffCtx(f.l1), { type: 'instruction', locale: 'ru' });
  const detail = await templateDetail(staffCtx(f.l1), { templateId: template!.templateId });
  const make = (title: string) => createDraftArticle(staffCtx(f.l1), { summary: 'Ответ в одном предложении.', locale: 'ru', title, audience: 'clients', type: 'instruction', templateId: template!.templateId });
  const first = await make('Как настроить склад');
  const second = await make('Как настроить кассу');
  const docOf = async (number: number) => (await solutionEditorState(staffCtx(f.l1), { number }))!.current.doc;
  const a = await docOf(first.number);
  const b = await docOf(second.number);
  // Блоки те же по виду и тексту, идентификаторы новые: две статьи не делят идентификаторы с шаблоном и между собой.
  const shape = (doc: unknown) => JSON.parse(JSON.stringify(doc).replace(/"id":"[^"]+"/g, '"id":"x"'));
  expect(shape(a)).toEqual(shape(detail!.doc));
  expect(shape(b)).toEqual(shape(detail!.doc));
  const own = new Set(collectBlockIds(detail!.doc));
  expect(collectBlockIds(a).filter((id) => own.has(id))).toEqual([]);
  expect(collectBlockIds(a).filter((id) => collectBlockIds(b).includes(id))).toEqual([]);
  // Без выбора шаблона статья вида берёт шаблон по умолчанию своего языка.
  const plain = await createDraftArticle(staffCtx(f.l1), { summary: 'Ответ в одном предложении.', locale: 'en', title: 'Release 5.12', audience: 'clients', type: 'release_note', templateId: 'default' });
  const [release] = await listTemplates(staffCtx(f.l1), { type: 'release_note', locale: 'en' });
  expect(shape(await docOf(plain.number))).toEqual(shape((await templateDetail(staffCtx(f.l1), { templateId: release!.templateId }))!.doc));
  // Шаблон другого вида или языка: неверный ввод; несуществующий: не найдено.
  await expect(createDraftArticle(staffCtx(f.l1), { summary: 'Ответ в одном предложении.', locale: 'uz', title: 'X', audience: 'clients', type: 'instruction', templateId: template!.templateId })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(createDraftArticle(staffCtx(f.l1), { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'X', audience: 'clients', type: 'faq', templateId: template!.templateId })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(createDraftArticle(staffCtx(f.l1), { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'X', audience: 'clients', type: 'faq', templateId: '019ad000-0000-7000-8000-0000000000ff' })).rejects.toMatchObject({ code: 'not_found' });
});

test('solution template keeps the three stage 1 headings', async () => {
  for (const locale of LOCALES) {
    const labels = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8')).agent.solutions.template as { what: string; why: string; do: string };
    const [row] = await listTemplates(staffCtx(f.l1), { type: 'solution', locale });
    const doc = (await templateDetail(staffCtx(f.l1), { templateId: row!.templateId }))!.doc;
    // Шаблон из данных совпадает с заготовкой этапа 1 по блокам и тексту: articleTemplate без строк шаблона даёт то же.
    const stage1 = solutionTemplate(labels, newId);
    const shape = (value: unknown) => JSON.parse(JSON.stringify(value).replace(/"id":"[^"]+"/g, '"id":"x"'));
    expect(shape(doc), locale).toEqual(shape(stage1));
    expect(shape(articleTemplate('solution', labels, newId, doc))).toEqual(shape(stage1));
    expect(shape(articleTemplate('solution', labels, newId))).toEqual(shape(stage1));
  }
});

test('level 4 cannot edit a template, level 5 can, with an audit row', async () => {
  const [row] = await listTemplates(staffCtx(f.l1), { type: 'faq', locale: 'ru' });
  const doc = { version: 1 as const, blocks: [p('faqanswer01', 'Короткий ответ')] };
  const l2 = await staffWithRole('agent_l2');
  await expect(saveTemplate(staffCtx(l2), { templateId: row!.templateId, name: 'Вопрос', doc })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(saveTemplate(staffCtx(l2), { type: 'faq', locale: 'ru', name: 'Короткий вопрос', doc })).rejects.toMatchObject({ code: 'forbidden' });
  // База держит то же: прямой запрос уровня 4 не меняет и не создаёт шаблон.
  expect((await asActor(pools.app, l2.actor, (c) => c.query(`update hdk_templates set name = 'Взлом' where template_id = $1`, [row!.templateId]))).rowCount).toBe(0);
  await expect(asActor(pools.app, l2.actor, (c) => c.query(`insert into hdk_templates (type, locale, name, doc) values ('faq', 'ru', 'Взлом', '{"version":1,"blocks":[]}')`))).rejects.toMatchObject({ code: '42501' });
  // Управляющий (личный уровень 5 в одном пространстве) правит шаблон по умолчанию и создаёт новый.
  const manager = await staffWithRole('agent_l2');
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) select space_id, $1, 5 from hdk_spaces where code = 'internal'`, [manager.userId]);
  await saveTemplate(staffCtx(manager), { templateId: row!.templateId, name: 'Вопрос и ответ', doc });
  const created = await saveTemplate(staffCtx(manager), { type: 'faq', locale: 'ru', name: 'Короткий вопрос', doc, position: 2 });
  expect(created.created).toBe(true);
  expect((await templateDetail(staffCtx(f.l1), { templateId: row!.templateId }))!.doc).toEqual(doc);
  expect((await listTemplates(staffCtx(f.l1), { type: 'faq', locale: 'ru' })).map((r) => [r.name, r.isDefault])).toEqual([
    ['Вопрос и ответ', true],
    ['Короткий вопрос', false],
  ]);
  expect((await audit('kb.template_saved')).map((r) => [r.actor_id, r.object_id, r.diff])).toEqual([
    [manager.userId, row!.templateId, { type: 'faq', locale: 'ru', name: 'Вопрос и ответ', from: 'Вопрос и ответ', created: false }],
    [manager.userId, created.templateId, { type: 'faq', locale: 'ru', name: 'Короткий вопрос', created: true }],
  ]);
  // Новый шаблон управляющий не делает шаблоном по умолчанию: это делает только миграция (база).
  await expect(
    asActor(pools.app, manager.actor, (c) => c.query(`insert into hdk_templates (type, locale, name, doc, is_default) values ('faq', 'en', 'X', '{"version":1,"blocks":[]}', true)`)),
  ).rejects.toMatchObject({ code: '42501' });
});

test('default template cannot be deleted', async () => {
  const admin = staffCtx(await staffWithRole('admin'));
  const [row] = await listTemplates(admin, { type: 'regulation', locale: 'en' });
  await expect(deleteTemplate(admin, { templateId: row!.templateId })).rejects.toMatchObject({ code: 'conflict' });
  await expect(asActor(pools.app, admin.actor, (c) => c.query(`delete from hdk_templates where template_id = $1`, [row!.templateId]))).rejects.toMatchObject({ code: '42501' });
  // Вид и язык шаблона не меняются и прямым запросом.
  await expect(asActor(pools.app, admin.actor, (c) => c.query(`update hdk_templates set locale = 'ru' where template_id = $1`, [row!.templateId]))).rejects.toMatchObject({ code: '42501' });
  // Свой шаблон управляющий удаляет, с записью в журнале; уровень 4 нет.
  const doc = { version: 1 as const, blocks: [p('regorder001', 'Порядок')] };
  const created = await saveTemplate(admin, { type: 'regulation', locale: 'en', name: 'Short regulation', doc });
  await expect(deleteTemplate(staffCtx(await staffWithRole('care')), { templateId: created.templateId })).rejects.toMatchObject({ code: 'forbidden' });
  await deleteTemplate(admin, { templateId: created.templateId });
  expect(await templateDetail(admin, { templateId: created.templateId })).toBeNull();
  expect((await audit('kb.template_deleted')).map((r) => [r.object_id, r.diff])).toEqual([[created.templateId, { type: 'regulation', locale: 'en', name: 'Short regulation' }]]);
});

test('template doc is checked by the document schema', async () => {
  const admin = staffCtx(await staffWithRole('admin'));
  const bad = [
    { version: 1, blocks: [{ type: 'script', attrs: { id: 'scr0000001' } }] },
    { version: 1, blocks: [{ type: 'paragraph', attrs: { id: 'lnk0000001' }, content: [{ type: 'text', text: 'x', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] }] }] },
    // Изображение в шаблоне: шаблон общий для всех пространств, снимок одного пространства в нём не нужен.
    { version: 1, blocks: [{ type: 'image', attrs: { id: 'img0000001', fileId: '019ad000-0000-7000-8000-000000000001', alt: '' } }] },
    { version: 1, blocks: [p('dup0000001', 'a'), p('dup0000001', 'b')] },
  ];
  for (const doc of bad) await expect(saveTemplate(admin, { type: 'faq', locale: 'ru', name: 'Плохой', doc }), JSON.stringify(doc)).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(saveTemplate(admin, { type: 'ai_fragment', locale: 'ru', name: 'AI', doc: { version: 1, blocks: [] } })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(saveTemplate(admin, { type: 'faq', locale: 'ru', name: ' ', doc: { version: 1, blocks: [] } })).rejects.toMatchObject({ code: 'invalid_input' });
  // База держит форму документа.
  await expect(asActor(pools.app, admin.actor, (c) => c.query(`insert into hdk_templates (type, locale, name, doc) values ('faq', 'ru', 'X', '{"version":2,"blocks":[]}')`))).rejects.toMatchObject({ code: '23514' });
  expect((await listTemplates(admin)).filter((row) => !row.isDefault)).toEqual([]);
});
