import { afterEach, beforeEach, expect, test } from 'vitest';
import { runCli } from '@/cli/commands';
import type { SystemActor } from '@/db/with-actor';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { createDraftArticle, readPublishedSolution } from '@/modules/hdk/api/articles';
import { publishedChecklists, regulationMatrix } from '@/modules/hdk/api/regulations';
import { bindRegulation, listRegulations, regulationForTicket, transferPlaybooks } from '@/modules/hdk/api/regulations';
import { getPlaybook, savePlaybook } from '@/modules/hdr/api';
import { clientCtx, staffCtx, staffWithRole } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { audit, member, publish, writeSummary } from './helpers/kb-flow';
import { VISITOR } from './helpers/kb-reader';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Регламенты вместо памяток первой линии (веха K4, поток Г, задача 11; KB-54; решение 17 плана K4, решение владельца
// 0229). Перенос создаёт из каждой памятки черновик регламента во "Внутреннем" с автором, равным владельцу памятки,
// и привязку "модуль и тип обращения"; "Коротко" пишет и публикует человек. Пока регламент не опубликован, обращение
// показывает прежнюю памятку; таблица памяток остаётся (откат на один выпуск, решение 0228). Привязку меняет уровень 4
// в пространстве статьи с записью в журнал аудита. Клиенту и посетителю привязки и регламенты закрыты.

const SYSTEM: SystemActor = { type: 'system', job: 'kb.playbooks_transfer' };
let f: Fixture;
let reports: string;
let stock: string;

beforeEach(async () => {
  f = await seedTwoOrgs();
  setJobQueueForTests(new MemoryJobQueue());
  const productModule = async (name: string) => (await pools.root.query(`insert into hdr_product_modules (code, name) values ($1, $2) returning module_id`, [`krg-${Date.now()}-${Math.random()}`, { ru: name }])).rows[0].module_id as string;
  reports = await productModule('Отчёты');
  stock = await productModule('Склад');
  await pools.root.query(`delete from hdr_l1_playbooks`);
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["smartup.uz"]'::jsonb)`);
});
afterEach(() => setJobQueueForTests(null));

const drafts = () =>
  pools.root
    .query(
      `select a.article_id, a.number, a.type, a.audience, a.owner_id, s.code as space, v.state, v.title, v.summary, v.doc, b.module_id, b.ticket_type, b.source_playbook_id
         from hdk_regulation_bindings b
         join hdk_articles a on a.article_id = b.article_id
         join hdk_spaces s on s.space_id = a.space_id
         join hdk_article_versions v on v.article_id = a.article_id
        order by b.ticket_type, b.module_id nulls last`,
    )
    .then((r) => r.rows);

async function publishRegulation(number: number) {
  const ctx = staffCtx(f.care);
  const saved = await writeSummary(ctx, number, 'ru', 'Что проверить до передачи на вторую линию.');
  const outcome = await publish(f.care, { articleId: '', number, versionId: saved.versionId }, saved.versionId);
  expect(outcome.status).toBe('published');
}

test('перенос: черновик регламента на каждую памятку с привязкой, автор - владелец памятки; повтор не дублирует; памятки остаются', async () => {
  const l2 = await staffWithRole('agent_l2');
  await savePlaybook(staffCtx(l2), { moduleId: reports, type: 'bug', body: '- Уточнён период отчёта\n- Проверено на другом пользователе' });
  await savePlaybook(staffCtx(f.care), { moduleId: null, type: 'question', body: '- Версия приложения клиента' });

  expect(await transferPlaybooks(SYSTEM)).toEqual({ created: 2, skipped: 0 });
  const rows = await drafts();
  expect(rows).toHaveLength(2);
  const [bug, question] = rows;
  expect(bug).toMatchObject({ type: 'regulation', audience: 'internal', space: 'internal', owner_id: l2.userId, state: 'draft', module_id: reports, ticket_type: 'bug' });
  expect(question).toMatchObject({ type: 'regulation', owner_id: f.care.userId, state: 'draft', module_id: null, ticket_type: 'question' });
  // "Коротко" пишет только человек (решения 0209 и 0221): перенос оставляет поле пустым.
  expect(bug.summary ?? '').toBe('');
  expect(JSON.stringify(bug.doc)).toContain('Уточнён период отчёта');
  expect(JSON.stringify(bug.doc)).toContain('Проверено на другом пользователе');
  expect(bug.title).toContain('Отчёты');
  // Черновик не опубликован: копии для читателей нет.
  expect((await pools.root.query(`select count(*)::int as n from hdk_published where type = 'regulation'`)).rows[0].n).toBe(0);
  expect(await audit('kb.regulation_bound')).toHaveLength(2);
  // Экран памяток: привязки с заголовком черновика, не опубликованы, с памяткой-источником.
  expect(await publishedChecklists(staffCtx(f.l1), 'ru')).toEqual([]);
  const listed = await listRegulations(staffCtx(f.l1));
  expect(listed).toEqual([
    { number: Number(bug.number), title: bug.title, published: false, moduleId: reports, type: 'bug', sourcePlaybookId: bug.source_playbook_id },
    { number: Number(question.number), title: question.title, published: false, moduleId: null, type: 'question', sourcePlaybookId: question.source_playbook_id },
  ]);

  expect(await transferPlaybooks(SYSTEM)).toEqual({ created: 0, skipped: 2 });
  expect(await drafts()).toHaveLength(2);
  expect((await pools.root.query(`select count(*)::int as n from hdk_articles where type = 'regulation'`)).rows[0].n).toBe(2);
  // Памятка остаётся: прежний код после отката читает её как раньше (решение 0228).
  expect(await getPlaybook(f.l1.actor, { moduleId: reports, type: 'bug' })).toMatchObject({ items: ['Уточнён период отчёта', 'Проверено на другом пользователе'] });
  // Новая памятка после переноса переносится следующим запуском.
  await savePlaybook(staffCtx(f.care), { moduleId: stock, type: 'bug', body: '- Остаток на складе' });
  expect(await transferPlaybooks(SYSTEM)).toEqual({ created: 1, skipped: 2 });
});

test('обращение: опубликованный регламент модуля и типа, пока не опубликован - прежняя памятка; памятка модуля важнее общего', async () => {
  await savePlaybook(staffCtx(f.care), { moduleId: reports, type: 'bug', body: '- Уточнён период отчёта' });
  await savePlaybook(staffCtx(f.care), { moduleId: null, type: 'bug', body: '- Версия приложения клиента' });
  await transferPlaybooks(SYSTEM);
  const l1 = staffCtx(f.l1);
  const [moduleBug, generalBug] = await drafts().then((rows) => [rows.find((r) => r.module_id === reports)!, rows.find((r) => r.module_id === null)!]);

  expect(await regulationForTicket(l1, { moduleId: reports, type: 'bug' })).toMatchObject({ kind: 'playbook', moduleId: reports, items: ['Уточнён период отчёта'] });
  await publishRegulation(Number(generalBug.number));
  // Общий регламент опубликован, но у модуля своя памятка: она важнее общего (FR-LINE-10).
  expect(await regulationForTicket(l1, { moduleId: reports, type: 'bug' })).toMatchObject({ kind: 'playbook', moduleId: reports });
  // У модуля без своей памятки и регламента: общий опубликованный регламент типа, пункты из его документа.
  expect(await regulationForTicket(l1, { moduleId: stock, type: 'bug' })).toMatchObject({ kind: 'regulation', number: Number(generalBug.number), moduleId: null, items: ['Версия приложения клиента'] });
  await publishRegulation(Number(moduleBug.number));
  const shown = await regulationForTicket(l1, { moduleId: reports, type: 'bug' });
  const [first, second, third] = await regulationMatrix(l1, { locale: 'uz', pairs: [
    { moduleId: reports, type: 'bug' }, { moduleId: stock, type: 'bug' }, { moduleId: reports, type: 'question' },
  ] });
  const checklists = await publishedChecklists(l1, 'uz');
  expect(checklists.find((item) => item.moduleId === reports && item.type === 'bug')).toMatchObject({
    number: Number(moduleBug.number), locale: 'ru', items: ['Уточнён период отчёта'],
  });
  expect(checklists.every((item) => !('doc' in item))).toBe(true);
  expect(first).toMatchObject({ kind: 'regulation', general: false, locale: 'ru' });
  expect(second).toMatchObject({ kind: 'regulation', general: true });
  expect(third).toBeNull();
  expect(shown).toMatchObject({ kind: 'regulation', number: Number(moduleBug.number), moduleId: reports, items: ['Уточнён период отчёта'] });
  expect(shown?.kind === 'regulation' && shown.title).toBe(moduleBug.title);
  expect(await regulationForTicket(l1, { moduleId: reports, type: 'question' })).toBeNull();
});

test('привязка: уровень 4 в пространстве статьи, журнал kb.regulation_bound; ниже уровня и не регламент - отказ', async () => {
  const author = staffCtx(f.l1);
  const created = await createDraftArticle(author, { locale: 'ru', title: 'Регламент приёма ошибок отчётов', audience: 'internal', type: 'regulation', doc: { version: 1, blocks: [] } });
  await expect(bindRegulation(author, { number: created.number, moduleId: reports, type: 'bug' })).rejects.toMatchObject({ code: 'forbidden' });
  await bindRegulation(staffCtx(f.care), { number: created.number, moduleId: reports, type: 'bug' });
  const [row] = (await pools.root.query(`select article_id, module_id, ticket_type, source_playbook_id from hdk_regulation_bindings`)).rows;
  expect(row).toEqual({ article_id: created.articleId, module_id: reports, ticket_type: 'bug', source_playbook_id: null });
  expect(await audit('kb.regulation_bound')).toEqual([expect.objectContaining({ actor_id: f.care.userId, object_id: created.articleId })]);
  // Та же пара модуля и типа получает другой регламент: строка одна.
  const other = await createDraftArticle(author, { locale: 'ru', title: 'Новый регламент ошибок отчётов', audience: 'internal', type: 'regulation', doc: { version: 1, blocks: [] } });
  await bindRegulation(staffCtx(f.care), { number: other.number, moduleId: reports, type: 'bug' });
  expect((await pools.root.query(`select article_id from hdk_regulation_bindings`)).rows).toEqual([{ article_id: other.articleId }]);
  // Не регламент привязать нельзя.
  const faq = await createDraftArticle(author, { locale: 'ru', title: 'Вопрос про отчёты', audience: 'internal', type: 'faq', doc: { version: 1, blocks: [] } });
  await expect(bindRegulation(staffCtx(f.care), { number: faq.number, moduleId: reports, type: 'question' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(bindRegulation(staffCtx(f.care), { number: other.number, moduleId: reports, type: 'incident' })).rejects.toMatchObject({ code: 'invalid_input' });
  // Прямая запись в обход кода: политика базы держит уровень 4.
  await expect(
    asActor(pools.app, f.l1.actor, (c) => c.query(`insert into hdk_regulation_bindings (article_id, module_id, ticket_type) values ($1, $2, 'question')`, [other.articleId, stock])),
  ).rejects.toMatchObject({ code: '42501' });
});

test('клиент и посетитель не читают привязки и регламент; agent_l1 видит; сотрудник с уровнем 0 во "Внутреннем" - нет', async () => {
  await savePlaybook(staffCtx(f.care), { moduleId: reports, type: 'bug', body: '- Уточнён период отчёта' });
  await transferPlaybooks(SYSTEM);
  const [bug] = await drafts();
  await publishRegulation(Number(bug.number));

  const count = (actor: Parameters<typeof asActor>[1]) => asActor(pools.app, actor, (c) => c.query(`select count(*)::int as n from hdk_regulation_bindings`)).then((r) => r.rows[0].n as number);
  expect(await count(f.aUser.actor)).toBe(0);
  expect(await count(VISITOR)).toBe(0);
  expect(await count(f.l1.actor)).toBe(1);
  expect(await readPublishedSolution(await clientCtx(f.aUser), { number: Number(bug.number), locale: 'ru' })).toBeNull();

  expect(await regulationForTicket(staffCtx(f.l1), { moduleId: reports, type: 'bug' })).toMatchObject({ kind: 'regulation' });
  const outsider = await member('agent_l2', 0, ['internal']);
  expect(await count(outsider.actor)).toBe(0);
  // Регламент ему не виден: обращение показывает прежнюю памятку.
  expect(await regulationForTicket(staffCtx(outsider), { moduleId: reports, type: 'bug' })).toMatchObject({ kind: 'playbook' });
});

test('команда hub kb:playbooks-transfer переносит памятки и печатает итог', async () => {
  await savePlaybook(staffCtx(f.care), { moduleId: reports, type: 'bug', body: '- Уточнён период отчёта' });
  const lines: string[] = [];
  const io = { env: { ...process.env }, out: (line: string) => void lines.push(line), err: (line: string) => void lines.push(line), readSecret: async () => '' };
  expect(await runCli(['kb:playbooks-transfer'], io)).toBe(0);
  expect(lines.join('\n')).toContain('Черновиков регламентов создано: 1');
  expect(await runCli(['kb:playbooks-transfer'], io)).toBe(0);
  expect(lines.at(-1)).toContain('создано: 0');
  expect(await drafts()).toHaveLength(1);
});
