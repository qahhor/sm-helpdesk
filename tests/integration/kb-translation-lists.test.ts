import { afterEach, beforeEach, expect, test } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { runTranslationJob } from '@/modules/hdk/api/ai-jobs';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { saveSolutionDraft, solutionEditorState } from '@/modules/hdk/api/editor';
import { publishSolution } from '@/modules/hdk/api/publish';
import { myTasks } from '@/modules/hdk/api/tasks';
import { listTranslationWork } from '@/modules/hdk/api/translation-lists';
import { requestMachineTranslation } from '@/modules/hdk/api/translations';
import { staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';
import { spaceId, writeSummary } from './helpers/kb-flow';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Списки "Нужен перевод", "Устарели", "Машинные" и группа "Переводы" в "Моих задачах" (веха K5, поток А, задача 3;
// KB-22, SK1 шаг 7, SK2 шаг 3; решения 4 и 5 плана K5, ответ на вопрос 3 в 0245). Модель сама не вызывается.

const SYSTEM: SystemActor = { type: 'system', job: 'kb.translate' };
let f: Fixture;
let jobs: MemoryJobQueue;
let moduleId: string;

const p = (id: string, text: string) => ({ type: 'paragraph' as const, attrs: { id }, content: [{ type: 'text' as const, text }] });
const step = (id: string, text: string) => ({ type: 'step' as const, attrs: { id }, content: [p(`${id}p`, text)] });
const ORIGINAL = { version: 1 as const, blocks: [p('pwhat00001', 'Отчёт не строится'), step('step000001', 'Откройте раздел «Склад»'), step('step000002', 'Нажмите «Провести»')] };

beforeEach(async () => {
  f = await seedTwoOrgs();
  jobs = new MemoryJobQueue();
  setJobQueueForTests(jobs);
  setAiClientForTests(new StubAiClient());
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('tl-${Date.now()}-${Math.random()}', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`delete from hdc_settings where code in ('kb.allowed_domains', 'ai.daily_limit')`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["smartup.uz"]')`);
});
afterEach(() => {
  setJobQueueForTests(null);
  setAiClientForTests();
});

const l2 = () => staffWithRole('agent_l2').then(staffCtx);

async function publishOriginal(title = 'Отчёт не строится') {
  const created = await createDraftArticle(staffCtx(f.l1), { summary: 'Ответ в одном предложении.', locale: 'ru', title, audience: 'clients', moduleId, doc: ORIGINAL });
  const ru = await solutionEditorState(staffCtx(f.l1), { number: created.number });
  expect((await publishSolution(await l2(), { number: created.number, locale: 'ru', versionId: ru!.current.versionId, revision: ru!.current.revision, confirmFindings: false })).status).toBe('published');
  return created;
}

const mine = (rows: { number: number; locale: string; kind: string }[], number: number) => rows.filter((row) => row.number === number).map((row) => `${row.kind}:${row.locale}`).sort();

test('непереведённая статья в "Нужен перевод" на каждый недостающий язык; машинный перевод в "Машинные"; после публикации оригинала в "Устарели"', async () => {
  const a = await publishOriginal();
  const missing = await listTranslationWork(staffCtx(f.l1), { kind: 'missing', spaceCode: 'clients' });
  expect(mine(missing, a.number)).toEqual(['missing:en', 'missing:uz']);
  expect(missing.find((row) => row.number === a.number)).toMatchObject({ title: 'Отчёт не строится', spaceCode: 'clients', originalVersion: 1, changedBlocks: null });
  expect(mine(await listTranslationWork(staffCtx(f.l1), { kind: 'missing', locale: 'uz' }), a.number)).toEqual(['missing:uz']);
  // Модель сама не вызывается: задач перевода нет.
  expect(jobs.sent.filter((job) => job.name === 'kb.translate')).toEqual([]);

  // Машинный перевод на узбекский опубликован с "Коротко" сотрудника.
  await requestMachineTranslation(staffCtx(f.l1), { number: a.number, locale: 'uz' });
  await runTranslationJob(SYSTEM, { articleId: a.articleId, locale: 'uz' });
  await writeSummary(staffCtx(f.l1), a.number, 'uz', 'Hisobot qisqacha.');
  const uz = await solutionEditorState(staffCtx(f.l1), { number: a.number, locale: 'uz' });
  expect((await publishSolution(await l2(), { number: a.number, locale: 'uz', versionId: uz!.current.versionId, revision: uz!.current.revision, confirmFindings: false })).status).toBe('published');
  expect(mine(await listTranslationWork(staffCtx(f.l1), { kind: 'missing' }), a.number)).toEqual(['missing:en']);
  expect(mine(await listTranslationWork(staffCtx(f.l1), { kind: 'machine' }), a.number)).toEqual(['machine:uz']);

  // Оригинал изменён и опубликован снова: перевод устарел, один блок изменился.
  const ru = await solutionEditorState(staffCtx(f.l1), { number: a.number });
  const changed = { ...ORIGINAL, blocks: [ORIGINAL.blocks[0], step('step000001', 'Откройте раздел «Склад» и выберите период'), ORIGINAL.blocks[2]] };
  const saved = await saveSolutionDraft(staffCtx(f.l1), { number: a.number, locale: 'ru', versionId: ru!.current.versionId, revision: ru!.current.revision, title: ru!.current.title, doc: changed });
  if (saved.status !== 'saved') throw new Error('не сохранено');
  expect((await publishSolution(await l2(), { number: a.number, locale: 'ru', versionId: saved.versionId, revision: saved.revision, confirmFindings: false })).status).toBe('published');
  const outdated = await listTranslationWork(staffCtx(f.l1), { kind: 'outdated' });
  expect(mine(outdated, a.number)).toEqual(['outdated:uz']);
  expect(outdated.find((row) => row.number === a.number)).toMatchObject({ originalVersion: 2, changedBlocks: 1 });
  expect(mine(await listTranslationWork(staffCtx(f.l1), { kind: 'machine' }), a.number)).toEqual([]);
  // Пространство без статьи: пусто.
  expect(mine(await listTranslationWork(staffCtx(f.l1), { kind: 'outdated', spaceCode: 'help' }), a.number)).toEqual([]);
});

test('сотрудник уровня 0 в пространстве строк не видит; неверный вход отклоняется', async () => {
  const a = await publishOriginal();
  const blind = await staffWithRole('agent_l1');
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, 0)`, [await spaceId('clients'), blind.userId]);
  expect(mine(await listTranslationWork(staffCtx(blind), { kind: 'missing' }), a.number)).toEqual([]);
  await expect(listTranslationWork(staffCtx(f.l1), { kind: 'all' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(listTranslationWork(staffCtx(f.l1), { kind: 'missing', spaceCode: 'Чужое пространство' })).rejects.toMatchObject({ code: 'invalid_input' });
});

test('группа "Переводы" у владельца статьи и ни у кого больше', async () => {
  const a = await publishOriginal('Остаток не списывается');
  const owner = await myTasks(staffCtx(f.l1));
  expect(owner.translations.filter((row) => row.number === a.number).map((row) => `${row.kind}:${row.locale}`).sort()).toEqual(['missing:en', 'missing:uz']);
  expect(owner.translations.find((row) => row.number === a.number)).toMatchObject({ title: 'Остаток не списывается' });
  const filtered = await myTasks(staffCtx(f.l1), { locale: 'uz', q: 'СПИСЫВ остат' });
  expect(filtered.translations.map((row) => row.locale)).toEqual(['uz']);
  expect((await myTasks(staffCtx(f.l1), { q: '#' + a.number, locale: 'ru' })).translations).toEqual([]);
  const other = await myTasks(await l2());
  expect(other.translations.filter((row) => row.number === a.number)).toEqual([]);
  const colleague = await myTasks(staffCtx(await staffWithRole('agent_l1')));
  expect(colleague.translations.filter((row) => row.number === a.number)).toEqual([]);
});
