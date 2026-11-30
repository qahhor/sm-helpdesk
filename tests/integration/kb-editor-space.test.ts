import { expect, test } from 'vitest';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { saveSolutionMeta } from '@/modules/hdk/api/editor';
import { saveSection } from '@/modules/hdk/api/spaces';
import { solutionTemplate } from '@/modules/hdk/template';
import { staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';

// Веха K0, задача 5 (KB-25, KB-33, KB-34; решение 0193): новое решение с видом и пространством, итог смены
// аудитории и пространства для экрана редактора. Аудиторию public точки входа сотрудника не принимают (решение 0188, п. 5).

const LABELS = { what: 'Что видит пользователь', why: 'Почему так происходит', do: 'Что сделать' };
let serial = 0;
const newId = () => `kes${String(++serial).padStart(10, '0')}`;
const doc = () => solutionTemplate(LABELS, newId);
const placeOf = (number: number) =>
  pools.root.query(`select s.code, a.section_id, a.type, a.audience from hdk_articles a join hdk_spaces s using (space_id) where a.number = $1`, [number]).then((r) => r.rows[0]);

test('new article takes the chosen type and space; without them it is a solution in the space of its audience', async () => {
  const l2 = staffCtx(await staffWithRole('agent_l2'));
  const plain = await createDraftArticle(l2, { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Без вида', audience: 'clients', doc: doc() });
  expect(await placeOf(plain.number)).toMatchObject({ code: 'clients', type: 'solution', section_id: null });
  const help = await createDraftArticle(l2, { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Инструкция в справке', audience: 'clients', type: 'instruction', spaceCode: 'help', doc: doc() });
  expect(await placeOf(help.number)).toMatchObject({ code: 'help', type: 'instruction', audience: 'clients' });
  const regulation = await createDraftArticle(l2, { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Регламент', audience: 'internal', type: 'regulation', spaceCode: 'internal', doc: doc() });
  expect(await placeOf(regulation.number)).toMatchObject({ code: 'internal', type: 'regulation' });
});

test('new article: wider than the space is a conflict, regulation for clients and public audience are invalid input', async () => {
  const l2 = staffCtx(await staffWithRole('agent_l2'));
  await expect(createDraftArticle(l2, { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Шире', audience: 'clients', spaceCode: 'internal', doc: doc() })).rejects.toMatchObject({ code: 'conflict' });
  await expect(createDraftArticle(l2, { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Регламент', audience: 'clients', type: 'regulation', doc: doc() })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(createDraftArticle(l2, { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Публичная', audience: 'public', spaceCode: 'help', doc: doc() })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(createDraftArticle(l2, { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Нет пространства', audience: 'internal', spaceCode: 'nowhere', doc: doc() })).rejects.toMatchObject({ code: 'not_found' });
  const count = await pools.root.query(`select count(*)::int as n from hdk_article_versions where title in ('Шире', 'Регламент', 'Публичная', 'Нет пространства')`);
  expect(count.rows[0].n).toBe(0);
});

test('product cannot create an article in any space', async () => {
  const product = staffCtx(await staffWithRole('product'));
  await expect(createDraftArticle(product, { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Нельзя', audience: 'internal', spaceCode: 'internal', doc: doc() })).rejects.toMatchObject({ code: 'forbidden' });
});

test('meta change returns where the article is now: the audience toggle moves it between "For clients" and "Internal"', async () => {
  const admin = staffCtx(await staffWithRole('admin'));
  const created = await createDraftArticle(admin, { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Переключатель', audience: 'clients', doc: doc() });
  const toInternal = await saveSolutionMeta(admin, { number: created.number, moduleId: null, audience: 'internal' });
  expect(toInternal).toEqual({ spaceCode: 'internal', sectionId: null, audience: 'internal', type: 'solution' });
  const section = await saveSection(admin, { code: 'help', parentId: null, names: { ru: 'Заказы' } });
  const toHelp = await saveSolutionMeta(admin, { number: created.number, moduleId: null, audience: 'internal', spaceCode: 'help', sectionId: section.sectionId });
  expect(toHelp).toEqual({ spaceCode: 'help', sectionId: section.sectionId, audience: 'internal', type: 'solution' });
  // Перенос без смены аудитории пишет solution.space_changed той же транзакцией.
  const audit = await pools.root.query(`select diff from hdc_audit_log where action = 'solution.space_changed' and object_id = $1`, [created.articleId]);
  expect(audit.rows).toHaveLength(1);
  expect(audit.rows[0].diff).toMatchObject({ number: created.number, toSection: section.sectionId });
});
