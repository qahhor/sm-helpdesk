import { afterEach, beforeEach, expect, test } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import type { AiRequest, AiResult } from '@/modules/hda/client/types';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { runTranslationJob } from '@/modules/hdk/api/ai-jobs';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { saveSolutionDraft, solutionEditorState } from '@/modules/hdk/api/editor';
import { publishSolution } from '@/modules/hdk/api/publish';
import { requestMachineTranslation, startManualTranslation, translationView } from '@/modules/hdk/api/translations';
import { staffCtx, staffWithRole } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { writeSummary } from './helpers/kb-flow';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Перевод рядом с оригиналом: машинные хеши и состояния блоков (веха K5, поток А, задача 1; KB-05, KB-22, UX-W-06;
// решение 2 плана K5). "На что смотреть при проверке", пункт 1: оригинал переопубликован, пока шла задача перевода.

const SYSTEM: SystemActor = { type: 'system', job: 'kb.translate' };
let f: Fixture;
let jobs: MemoryJobQueue;
let stub: RacingStub;
let moduleId: string;

/** Заглушка, которая перед ответом выполняет шаг теста: оригинал публикуется заново, пока модель "переводит". */
class RacingStub extends StubAiClient {
  before: (() => Promise<void>) | null = null;
  override async complete<T>(request: AiRequest<T>): Promise<AiResult<T>> {
    const step = this.before;
    this.before = null;
    if (step) await step();
    return super.complete(request);
  }
}

const p = (id: string, text: string) => ({ type: 'paragraph' as const, attrs: { id }, content: [{ type: 'text' as const, text }] });
const step = (id: string, text: string) => ({ type: 'step' as const, attrs: { id }, content: [p(`${id}p`, text)] });
const ORIGINAL = { version: 1 as const, blocks: [p('pwhat00001', 'Отчёт не строится'), step('step000001', 'Откройте раздел «Склад»'), step('step000002', 'Нажмите «Провести»')] };

beforeEach(async () => {
  f = await seedTwoOrgs();
  jobs = new MemoryJobQueue();
  setJobQueueForTests(jobs);
  stub = new RacingStub((call) => ({ segments: [...call.data.matchAll(/<segment id="([^"]+)">([\s\S]*?)<\/segment>/g)].map((m) => ({ id: m[1], text: `UZ ${m[2]}` })) }));
  setAiClientForTests(stub);
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('ts-${Date.now()}-${Math.random()}', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`delete from hdc_settings where code in ('kb.allowed_domains', 'ai.daily_limit')`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["smartup.uz"]')`);
});
afterEach(() => {
  setJobQueueForTests(null);
  setAiClientForTests();
});

const l2 = () => staffWithRole('agent_l2').then(staffCtx);

async function state(number: number, locale: 'ru' | 'uz' | 'en') {
  const s = await solutionEditorState(staffCtx(f.l1), { number, locale });
  if (!s) throw new Error('нет языка');
  return s;
}

async function published() {
  const created = await createDraftArticle(staffCtx(f.l1), { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Отчёт не строится', audience: 'clients', moduleId, doc: ORIGINAL });
  const s = await state(created.number, 'ru');
  expect((await publishSolution(await l2(), { number: created.number, locale: 'ru', versionId: s.current.versionId, revision: s.current.revision, confirmFindings: false })).status).toBe('published');
  return created;
}

/** Правка и новая публикация оригинала: второй шаг изменён. */
async function republishOriginal(number: number) {
  const ru = await state(number, 'ru');
  const changed = { ...ORIGINAL, blocks: [ORIGINAL.blocks[0], step('step000001', 'Откройте раздел «Склад» и выберите период'), ORIGINAL.blocks[2]] };
  const saved = await saveSolutionDraft(staffCtx(f.l1), { number, locale: 'ru', versionId: ru.current.versionId, revision: ru.current.revision, title: ru.current.title, doc: changed });
  if (saved.status !== 'saved') throw new Error('не сохранено');
  expect((await publishSolution(await l2(), { number, locale: 'ru', versionId: saved.versionId, revision: saved.revision, confirmFindings: false })).status).toBe('published');
}

const states = (view: Awaited<ReturnType<typeof translationView>>) => Object.fromEntries(view.rows.map((row) => [row.blockId, row.state]));

test('машинный перевод пишет хеши блоков; правка блока человеком меняет его состояние на edited', async () => {
  const a = await published();
  expect(await requestMachineTranslation(staffCtx(f.l1), { number: a.number, locale: 'uz' })).toBe('started');
  await runTranslationJob(SYSTEM, { articleId: a.articleId, locale: 'uz' });
  const row = (await pools.root.query(`select machine_hashes, is_machine from hdk_article_versions where article_id = $1 and locale = 'uz' and state = 'draft'`, [a.articleId])).rows[0];
  expect(row.is_machine).toBe(true);
  expect(Object.keys(row.machine_hashes).sort()).toEqual(['pwhat00001', 'step000001', 'step000002']);

  const view = await translationView(staffCtx(f.l1), { number: a.number, locale: 'uz' });
  expect(states(view)).toEqual({ pwhat00001: 'machine', step000001: 'machine', step000002: 'machine' });
  expect(view).toMatchObject({ changed: 0, total: 3, sourceCurrent: true, translation: { isMachine: true, summary: '' } });

  // Сотрудник правит второй шаг: блок правлен человеком, остальные машинные.
  const uz = await state(a.number, 'uz');
  const doc = structuredClone(uz.current.doc) as unknown as { blocks: { content: { content: { text: string }[] }[] }[] };
  doc.blocks[1]!.content[0]!.content[0]!.text = 'Ombor bo‘limini oching';
  const saved = await saveSolutionDraft(staffCtx(f.l1), { number: a.number, locale: 'uz', versionId: uz.current.versionId, revision: uz.current.revision, title: uz.current.title, doc });
  expect(saved.status).toBe('saved');
  expect(states(await translationView(staffCtx(f.l1), { number: a.number, locale: 'uz' }))).toEqual({ pwhat00001: 'machine', step000001: 'edited', step000002: 'machine' });
  // Хеши сотрудник не пишет: при сохранении они те же, а записать их в обход кода не даёт база.
  expect((await pools.root.query(`select machine_hashes from hdk_article_versions where version_id = $1`, [uz.current.versionId])).rows[0].machine_hashes).toEqual(row.machine_hashes);
});

test('пункт 1: оригинал переопубликован во время задачи: перевод ложится со старой версией источника, изменённый блок устарел, публикация даёт outdated', async () => {
  const a = await published();
  const v1 = (await state(a.number, 'ru')).current.versionId;
  expect(await requestMachineTranslation(staffCtx(f.l1), { number: a.number, locale: 'uz' })).toBe('started');
  stub.before = () => republishOriginal(a.number);
  await runTranslationJob(SYSTEM, { articleId: a.articleId, locale: 'uz' });
  const uz = await state(a.number, 'uz');
  expect((await pools.root.query(`select source_version_id from hdk_article_versions where version_id = $1`, [uz.current.versionId])).rows[0].source_version_id).toBe(v1);

  const view = await translationView(staffCtx(f.l1), { number: a.number, locale: 'uz' });
  expect(states(view)).toEqual({ pwhat00001: 'machine', step000001: 'outdated', step000002: 'machine' });
  expect(view).toMatchObject({ changed: 1, total: 3, sourceCurrent: false });

  await writeSummary(staffCtx(f.l1), a.number, 'uz', 'Hisobot qisqacha.');
  const ready = await state(a.number, 'uz');
  expect((await publishSolution(await l2(), { number: a.number, locale: 'uz', versionId: ready.current.versionId, revision: ready.current.revision, confirmFindings: false })).status).toBe('published');
  expect((await pools.root.query(`select status from hdk_article_translations where article_id = $1 and locale = 'uz'`, [a.articleId])).rows[0].status).toBe('outdated');
  expect((await pools.root.query(`select is_outdated, is_machine from hdk_published where article_id = $1 and locale = 'uz'`, [a.articleId])).rows[0]).toEqual({ is_outdated: true, is_machine: true });
});

test('машинные хеши пишет только система: сотрудник не ставит их ни вставкой, ни правкой', async () => {
  const a = await published();
  await requestMachineTranslation(staffCtx(f.l1), { number: a.number, locale: 'uz' });
  await runTranslationJob(SYSTEM, { articleId: a.articleId, locale: 'uz' });
  const uz = await state(a.number, 'uz');
  const update = (versionId: string, value: string) =>
    asActor(pools.app, f.l1.actor, (c) => c.query(`update hdk_article_versions set machine_hashes = $2::jsonb where version_id = $1`, [versionId, value]));
  await expect(update(uz.current.versionId, '{}')).rejects.toMatchObject({ code: '42501' });
  expect(await startManualTranslation(staffCtx(f.l1), { number: a.number, locale: 'en' })).toBe('started');
  const en = await state(a.number, 'en');
  await expect(update(en.current.versionId, '{"pwhat00001": "x"}')).rejects.toMatchObject({ code: '42501' });
});
