import { afterEach, beforeEach, expect, test } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { setAiClientForTests, StubAiClient } from '@/modules/hda/testing';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { runTranslationJob } from '@/modules/hdk/api/ai-jobs';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { solutionEditorState } from '@/modules/hdk/api/editor';
import { publishSolution } from '@/modules/hdk/api/publish';
import { confirmAndPublishTranslation, confirmTranslation, requestMachineTranslation, translationView } from '@/modules/hdk/api/translations';
import { staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';
import { spaceId, writeSummary } from './helpers/kb-flow';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// "Подтвердить перевод" и "Подтвердить и опубликовать" (веха K5, поток А, задача 2; KB-05, KB-63, SK3 шаги 3-4;
// решение 3 плана K5). Статус "проверен" язык получает только публикацией сотрудника с правом публикации; машинный
// перевод публикуется только с "Коротко", написанным человеком (решения 0209, 0221, 0245).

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
  setAiClientForTests(new StubAiClient((call) => ({ segments: [...call.data.matchAll(/<segment id="([^"]+)">([\s\S]*?)<\/segment>/g)].map((m) => ({ id: m[1], text: `UZ ${m[2]}` })) })));
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('tc-${Date.now()}-${Math.random()}', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`delete from hdc_settings where code in ('kb.allowed_domains', 'ai.daily_limit')`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["smartup.uz"]')`);
});
afterEach(() => {
  setJobQueueForTests(null);
  setAiClientForTests();
});

const l2 = () => staffWithRole('agent_l2').then(staffCtx);
const translationRow = (articleId: string) =>
  pools.root.query(`select status, published_version_id is not null as published from hdk_article_translations where article_id = $1 and locale = 'uz'`, [articleId]).then((r) => r.rows[0]);
const auditOf = (articleId: string) =>
  pools.root.query(`select action, created_on from hdc_audit_log where object_id = $1 and action in ('kb.translation_confirmed', 'solution.published', 'solution.text_read') order by created_on, action`, [articleId]).then((r) => r.rows);

async function uzState(number: number) {
  const s = await solutionEditorState(staffCtx(f.l1), { number, locale: 'uz' });
  if (!s) throw new Error('нет языка');
  return s;
}

/** Опубликованный русский оригинал и машинный черновик на узбекском. */
async function machineDraft() {
  const created = await createDraftArticle(staffCtx(f.l1), { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Отчёт не строится', audience: 'clients', moduleId, doc: ORIGINAL });
  const ru = await solutionEditorState(staffCtx(f.l1), { number: created.number });
  expect((await publishSolution(await l2(), { number: created.number, locale: 'ru', versionId: ru!.current.versionId, revision: ru!.current.revision, confirmFindings: false })).status).toBe('published');
  expect(await requestMachineTranslation(staffCtx(f.l1), { number: created.number, locale: 'uz' })).toBe('started');
  await runTranslationJob(SYSTEM, { articleId: created.articleId, locale: 'uz' });
  return created;
}

const ref = (s: Awaited<ReturnType<typeof uzState>>) => ({ number: s.number, locale: 'uz', versionId: s.current.versionId, revision: s.current.revision });

test('автор подтверждает перевод: пометка машинного снята, журнал той же транзакцией; статус языка меняет только публикация', async () => {
  const a = await machineDraft();
  await writeSummary(staffCtx(f.l1), a.number, 'uz', 'Hisobot qisqacha.');
  const s = await uzState(a.number);
  const before = await translationRow(a.articleId);
  const { revision } = await confirmTranslation(staffCtx(f.l1), ref(s));
  expect(revision).not.toBe(s.current.revision);
  expect((await pools.root.query(`select is_machine from hdk_article_versions where version_id = $1`, [s.current.versionId])).rows[0].is_machine).toBe(false);
  expect((await auditOf(a.articleId)).map((row) => row.action)).toEqual(['solution.published', 'kb.translation_confirmed']);
  // Подтверждение не публикует и не меняет состояние языка.
  expect(await translationRow(a.articleId)).toEqual(before);
  expect(before.published).toBe(false);
  // Подтверждённый перевод: машинных блоков больше нет.
  expect((await translationView(staffCtx(f.l1), { number: a.number, locale: 'uz' })).rows.every((row) => row.state !== 'machine')).toBe(true);
  // Устаревшая страница (старая версия строки) получает конфликт.
  await expect(confirmTranslation(staffCtx(f.l1), ref(s))).rejects.toMatchObject({ code: 'conflict' });
  // Автор не публикует.
  await expect(confirmAndPublishTranslation(staffCtx(f.l1), { ...ref(s), revision })).rejects.toMatchObject({ code: 'forbidden' });
  expect((await publishSolution(await l2(), { ...ref(s), revision, confirmFindings: false })).status).toBe('published');
  expect(await translationRow(a.articleId)).toEqual({ status: 'reviewed', published: true });
  expect((await pools.root.query(`select is_machine from hdk_published where article_id = $1 and locale = 'uz'`, [a.articleId])).rows[0].is_machine).toBe(false);
});

test('публикующий публикует машинный перевод до подтверждения при "Коротко", написанном человеком: копия машинная, статус machine', async () => {
  const a = await machineDraft();
  const draft = await uzState(a.number);
  // Без "Коротко" на языке перевода машинный перевод не публикуется (решения 0209, 0221).
  expect(await publishSolution(await l2(), { ...ref(draft), confirmFindings: false })).toMatchObject({ status: 'not_ready' });
  await writeSummary(staffCtx(f.l1), a.number, 'uz', 'Hisobot qisqacha.');
  const s = await uzState(a.number);
  expect((await publishSolution(await l2(), { ...ref(s), confirmFindings: false })).status).toBe('published');
  expect(await translationRow(a.articleId)).toEqual({ status: 'machine', published: true });
  expect((await pools.root.query(`select is_machine from hdk_published where article_id = $1 and locale = 'uz'`, [a.articleId])).rows[0].is_machine).toBe(true);

  // Опубликованный машинный перевод без черновика: "Подтвердить и опубликовать" делает черновик копией, подтверждает и
  // публикует одной транзакцией.
  const published = await uzState(a.number);
  expect(published.current.state).toBe('published');
  expect(await confirmAndPublishTranslation(await l2(), ref(published))).toEqual({ version: 2 });
  expect(await translationRow(a.articleId)).toEqual({ status: 'reviewed', published: true });
  expect((await pools.root.query(`select is_machine from hdk_published where article_id = $1 and locale = 'uz'`, [a.articleId])).rows[0].is_machine).toBe(false);
});

test('"Подтвердить и опубликовать" без "Коротко": not_ready, ничего не изменилось', async () => {
  const a = await machineDraft();
  const s = await uzState(a.number);
  await expect(confirmAndPublishTranslation(await l2(), ref(s))).rejects.toMatchObject({ code: 'not_ready' });
  expect((await pools.root.query(`select is_machine from hdk_article_versions where version_id = $1`, [s.current.versionId])).rows[0].is_machine).toBe(true);
  expect((await auditOf(a.articleId)).map((row) => row.action)).toEqual(['solution.published']);
  expect((await translationRow(a.articleId)).published).toBe(false);
});

test('"Подтвердить и опубликовать" даёт статус reviewed и две записи журнала одной транзакцией', async () => {
  const a = await machineDraft();
  // Черновик держит живой блокировкой автор (KB-45): подтвердить чужую правку нельзя, ничего не меняется.
  await writeSummary(staffCtx(f.l1), a.number, 'uz', 'Hisobot qisqacha.');
  const locked = await uzState(a.number);
  await expect(confirmAndPublishTranslation(await l2(), ref(locked))).rejects.toMatchObject({ code: 'conflict' });
  await pools.root.query(`delete from hdk_draft_locks where article_id = $1`, [a.articleId]);
  const publisher = await l2();
  await writeSummary(publisher, a.number, 'uz', 'Hisobot qisqacha, tekshirildi.');
  const s = await uzState(a.number);
  jobs.sent.length = 0;
  expect(await confirmAndPublishTranslation(publisher, ref(s))).toEqual({ version: 1 });
  expect(await translationRow(a.articleId)).toEqual({ status: 'reviewed', published: true });
  const rows = (await auditOf(a.articleId)).slice(1);
  expect(rows.map((row) => row.action).sort()).toEqual(['kb.translation_confirmed', 'solution.published']);
  // now() одинаково внутри транзакции: обе записи сделаны одной транзакцией.
  expect(new Date(rows[0].created_on).getTime()).toBe(new Date(rows[1].created_on).getTime());
  expect(jobs.sent).toEqual([{ name: 'kb.index', data: { articleId: a.articleId } }]);
  // Язык оригинала подтверждать нечего.
  await expect(confirmTranslation(staffCtx(f.l1), { ...ref(s), locale: 'ru' })).rejects.toMatchObject({ code: 'invalid_input' });
});

test('чужое пространство: экран, подтверждение и публикация отвечают not_found', async () => {
  const a = await machineDraft();
  const s = await uzState(a.number);
  const blind = await staffWithRole('agent_l2');
  await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, 0)`, [await spaceId('clients'), blind.userId]);
  await expect(translationView(staffCtx(blind), { number: a.number, locale: 'uz' })).rejects.toMatchObject({ code: 'not_found' });
  await expect(confirmTranslation(staffCtx(blind), ref(s))).rejects.toMatchObject({ code: 'not_found' });
  await expect(confirmAndPublishTranslation(staffCtx(blind), ref(s))).rejects.toMatchObject({ code: 'not_found' });
  expect((await pools.root.query(`select is_machine from hdk_article_versions where version_id = $1`, [s.current.versionId])).rows[0].is_machine).toBe(true);
});

test('U-I5: "Подтвердить и опубликовать" недоверенного текста принимает отмеченные находки, как "Опубликовать"', async () => {
  const created = await createDraftArticle(staffCtx(f.l1), {
    summary: 'Ответ в одном предложении.',
    locale: 'ru',
    title: 'Очередь обмена',
    audience: 'clients',
    moduleId,
    doc: { version: 1 as const, blocks: [p('pwhat00001', 'Обмен стоит'), step('step000001', 'Выполните DROP TABLE exchange_queue;')] },
  });
  const ru = await solutionEditorState(staffCtx(f.l1), { number: created.number });
  expect((await publishSolution(await l2(), { number: created.number, locale: 'ru', versionId: ru!.current.versionId, revision: ru!.current.revision, confirmFindings: false })).status).toBe('published');
  // Текст статьи из недоверенного источника (FR-CAND-09): каждую находку перевода публикующий отмечает.
  await pools.root.query(`update hdk_articles set is_untrusted = true where article_id = $1`, [created.articleId]);
  expect(await requestMachineTranslation(staffCtx(f.l1), { number: created.number, locale: 'uz' })).toBe('started');
  await runTranslationJob(SYSTEM, { articleId: created.articleId, locale: 'uz' });
  const publisher = await l2();
  await writeSummary(publisher, created.number, 'uz', 'Almashinuv qisqacha.');
  const s = await uzState(created.number);
  const findings = s.review.untrusted?.findings ?? [];
  expect(findings.length).toBeGreaterThan(0);
  await expect(confirmAndPublishTranslation(publisher, ref(s))).rejects.toMatchObject({ code: 'not_ready' });
  expect(await confirmAndPublishTranslation(publisher, { ...ref(s), untrustedConfirmed: findings.map((finding) => finding.fingerprint) })).toEqual({ version: 1 });
});
