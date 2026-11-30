import { afterEach, beforeEach, expect, test } from 'vitest';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { clientSolutionPage } from '@/modules/hdk/api/client';
import { saveSolutionDraft, solutionEditorState } from '@/modules/hdk/api/editor';
import { publishSolution } from '@/modules/hdk/api/publish';
import { compareVersions, rollbackVersion, startEdit, versionDiff } from '@/modules/hdk/api/versions';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { clientCtx, staffCtx } from './helpers/auth';
import { asActor, pools, system } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Версии статьи (веха K1, задача 2; KB-02, KB-19, KB-61, UX-W-16, UX-W-17, SK2; решение 0202). Явная правка
// опубликованной создаёт черновик поверх неё, читатели видят прежнюю копию до публикации; разница с опубликованной,
// сравнение двух версий; откат публикует новую версию с текстом прежней и не переписывает историю. Поле "коротко" и
// версия Smartup доходят до копии и страницы клиента; пишет их только сотрудник.

let f: Fixture;
let jobs: MemoryJobQueue;
let moduleId: string;

const p = (id: string, text: string) => ({ type: 'paragraph' as const, attrs: { id }, content: [{ type: 'text' as const, text }] });
const step = (id: string, text: string) => ({ type: 'step' as const, attrs: { id }, content: [p(`${id}p`, text)] });
const doc = (...blocks: object[]) => ({ version: 1 as const, blocks });
const V1 = doc(p('pwhat00001', 'Остаток не списывается при проведении'), step('step000001', 'Откройте раздел Склад'));

beforeEach(async () => {
  f = await seedTwoOrgs();
  jobs = new MemoryJobQueue();
  setJobQueueForTests(jobs);
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('stock-${Date.now()}', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
  await pools.root.query(`insert into hdc_settings (code, value) values ('kb.allowed_domains', '["smartup.uz"]')`);
});
afterEach(() => setJobQueueForTests(null));

const author = () => staffCtx(f.l1);
const publisher = () => staffCtx(f.care);
/** Второй сотрудник последующей проверки отката (уровень 5 у роли admin). */
const second = () => f.adminStaff.userId;

async function state(number: number, ctx = author()) {
  const s = await solutionEditorState(ctx, { number });
  if (!s) throw new Error('нет статьи');
  return s;
}

/** Статья, опубликованная версией 1 с полем "коротко" и версией Smartup. */
async function published(fields: { summary?: string; productVersion?: string } = { summary: 'Остаток пересчитывается ночью.', productVersion: '5.12' }) {
  const created = await createDraftArticle(author(), { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Остаток не списывается', audience: 'clients', moduleId, doc: V1 });
  const s = await state(created.number);
  const saved = await saveSolutionDraft(author(), { number: created.number, locale: 'ru', versionId: s.current.versionId, revision: s.current.revision, title: 'Остаток не списывается', doc: V1, ...fields });
  if (saved.status !== 'saved') throw new Error('не сохранено');
  const outcome = await publishSolution(publisher(), { number: created.number, locale: 'ru', versionId: saved.versionId, revision: saved.revision, confirmFindings: false });
  expect(outcome).toEqual({ status: 'published', versionNumber: 1 });
  return created;
}

/** Правка и публикация новой версии текста от опубликованной. */
async function republish(number: number, text: string) {
  const started = await startEdit(author(), { number, locale: 'ru' });
  if (!('versionId' in started)) throw new Error('нет опубликованной');
  const body = doc(p('pwhat00001', text), step('step000001', 'Откройте раздел Склад'));
  const saved = await saveSolutionDraft(author(), { number, locale: 'ru', versionId: started.versionId, revision: started.revision, title: 'Остаток не списывается', doc: body });
  if (saved.status !== 'saved') throw new Error('не сохранено');
  return publishSolution(publisher(), { number, locale: 'ru', versionId: saved.versionId, revision: saved.revision, confirmFindings: false });
}

const audit = async (action: string) => (await pools.root.query(`select diff from hdc_audit_log where action = $1 order by created_on`, [action])).rows.map((r) => r.diff);

test('start edit creates a draft based on the published version and clients still read the old copy', async () => {
  const { number, articleId } = await published();
  const before = await state(number);
  expect(before.current.state).toBe('published');
  const started = await startEdit(author(), { number, locale: 'ru' });
  expect(started.status).toBe('started');
  const after = await state(number);
  expect(after.current.state).toBe('draft');
  expect(after.current.basedOnVersionId).toBe(before.current.versionId);
  // Черновик несёт текст и поля опубликованной; что изменилось начинается пустым.
  expect(after.current.title).toBe('Остаток не списывается');
  expect(after.current.summary).toBe('Остаток пересчитывается ночью.');
  expect(after.current.productVersion).toBe('5.12');
  expect(after.current.changeNote).toBe('');
  // Повторное нажатие открывает тот же черновик (другого сотрудника остановит блокировка, задача 3).
  const again = await startEdit(author(), { number, locale: 'ru' });
  expect(again).toMatchObject({ status: 'existing', versionId: after.current.versionId });
  expect(await audit('solution.edit_started')).toEqual([{ number, locale: 'ru', base: 1 }]);
  // Клиент видит прежний текст, пока черновик не опубликован (KB-19).
  if (!('versionId' in started)) throw new Error('нет опубликованной');
  await saveSolutionDraft(author(), { number, locale: 'ru', versionId: started.versionId, revision: started.revision, title: 'Новый заголовок', doc: doc(p('pwhat00001', 'Новый текст')) });
  const page = await clientSolutionPage(await clientCtx(f.aUser), { ref: String(number), locale: 'ru' });
  expect(page?.kind).toBe('solution');
  if (page?.kind !== 'solution') throw new Error('нет страницы');
  expect(page.solution.title).toBe('Остаток не списывается');
  expect(JSON.stringify(page.solution.doc)).toContain('Остаток не списывается при проведении');
  expect(JSON.stringify(page.solution.doc)).not.toContain('Новый текст');
  // Статья без опубликованной версии: черновика поверх нечего создавать.
  const fresh = await createDraftArticle(author(), { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Без публикации', audience: 'clients', doc: V1 });
  expect(await startEdit(author(), { number: fresh.number, locale: 'ru' })).toMatchObject({ status: 'existing' });
  void articleId;
});

test('first save after publishing without the button also sets the base', async () => {
  const { number } = await published();
  const s = await state(number);
  const saved = await saveSolutionDraft(author(), { number, locale: 'ru', versionId: s.current.versionId, revision: s.current.revision, title: 'Правка', doc: V1 });
  expect(saved.status).toBe('saved');
  expect((await state(number)).current.basedOnVersionId).toBe(s.current.versionId);
});

test('draft over published shows the diff with the published version', async () => {
  const { number } = await published();
  expect(await versionDiff(author(), { number, locale: 'ru' })).toBeNull();
  const started = await startEdit(author(), { number, locale: 'ru' });
  if (!('versionId' in started)) throw new Error('нет опубликованной');
  const body = doc(p('pwhat00001', 'Остаток не списывается при проведении документа'), step('step000001', 'Откройте раздел Склад'), p('pnew000001', 'Новый абзац'));
  await saveSolutionDraft(author(), { number, locale: 'ru', versionId: started.versionId, revision: started.revision, title: 'Остаток не списывается', doc: body, summary: 'Остаток пересчитывается утром.' });
  const diff = await versionDiff(author(), { number, locale: 'ru' });
  expect(diff?.from.state).toBe('published');
  expect(diff?.to.state).toBe('draft');
  expect(diff?.doc.counts).toEqual({ added: 1, removed: 0, changed: 1, moved: 0 });
  expect(diff?.title).toBeNull();
  expect(diff?.summary?.filter((w) => w.kind === 'added').map((w) => w.text)).toEqual(['утром.']);
});

test('compare any two versions of one language', async () => {
  const { number } = await published();
  expect(await republish(number, 'Второй текст')).toEqual({ status: 'published', versionNumber: 2 });
  expect(await republish(number, 'Третий текст')).toEqual({ status: 'published', versionNumber: 3 });
  const versions = (await state(number)).versions;
  const byNumber = (n: number) => versions.find((v) => v.number === n)!.versionId;
  const result = await compareVersions(author(), { number, locale: 'ru', from: byNumber(1), to: byNumber(3) });
  expect(result?.from.number).toBe(1);
  expect(result?.to.number).toBe(3);
  expect(result?.from.state).toBe('superseded');
  const changed = result?.doc.entries.find((entry) => entry.id === 'pwhat00001');
  expect(changed?.kind).toBe('changed');
  // Версия другого языка или выдуманная: пусто.
  expect(await compareVersions(author(), { number, locale: 'en', from: byNumber(1), to: byNumber(3) })).toBeNull();
});

test('rollback creates a new version from an old one, publishes it and keeps the history', async () => {
  const { number, articleId } = await published();
  await republish(number, 'Ошибочный текст');
  const v1 = (await state(number)).versions.find((v) => v.number === 1)!;
  expect(await rollbackVersion(publisher(), { number, locale: 'ru', versionId: v1.versionId, followUpReviewerId: second() })).toEqual({ status: 'rolled_back', versionNumber: 3 });
  const after = await state(number);
  expect(after.versions.map((v) => [v.number, v.state])).toEqual([
    [3, 'published'],
    [2, 'superseded'],
    [1, 'superseded'],
  ]);
  const copy = (await pools.root.query(`select doc, summary, product_version from hdk_published where article_id = $1 and locale = 'ru'`, [articleId])).rows[0];
  expect(JSON.stringify(copy.doc)).toContain('Остаток не списывается при проведении');
  expect(copy.summary).toBe('Остаток пересчитывается ночью.');
  expect(await audit('solution.rolled_back')).toEqual([{ number, locale: 'ru', from: 2, to: 1, version: 3 }]);
  // Откат это срочная правка (18.7, веха K2): переход draft -> published разрешён правилом срочной правки.
  expect((await pools.root.query(`select is_urgent from hdk_article_versions where article_id = $1 and number = 3`, [articleId])).rows[0].is_urgent).toBe(true);
  // Последующая проверка отката второму сотруднику (находка B5, решение 0216).
  expect((await pools.root.query(`select r.kind, r.reviewer_id, r.requested_by from hdk_reviews r join hdk_article_versions v on v.version_id = r.version_id where v.article_id = $1 and v.number = 3 and r.kind = 'follow_up'`, [articleId])).rows).toEqual([
    { kind: 'follow_up', reviewer_id: f.adminStaff.userId, requested_by: f.care.userId },
  ]);
  expect((await audit('kb.urgent_published')).map((d) => d.version)).toEqual([3]);
  expect((await audit('solution.published')).length).toBe(3);
  expect(jobs.sent.some((job) => job.name === 'kb.index' && (job.data as { articleId: string }).articleId === articleId)).toBe(true);
  // Действующая версия и черновик не откатываются; при черновике откат его не затирает.
  expect(await rollbackVersion(publisher(), { number, locale: 'ru', versionId: after.current.versionId, followUpReviewerId: second() })).toEqual({ status: 'current' });
  await startEdit(author(), { number, locale: 'ru' });
  expect(await rollbackVersion(publisher(), { number, locale: 'ru', versionId: v1.versionId, followUpReviewerId: second() })).toEqual({ status: 'has_draft' });
});

test('rollback needs a second staff member for the follow-up review', async () => {
  const { number, articleId } = await published();
  await republish(number, 'Второй текст');
  const v1 = (await state(number)).versions.find((v) => v.number === 1)!;
  // Без второго сотрудника, сам себе и сотрудник без уровня рецензента: отказ, история не меняется.
  await expect(rollbackVersion(publisher(), { number, locale: 'ru', versionId: v1.versionId })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(rollbackVersion(publisher(), { number, locale: 'ru', versionId: v1.versionId, followUpReviewerId: f.care.userId })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(rollbackVersion(publisher(), { number, locale: 'ru', versionId: v1.versionId, followUpReviewerId: f.l1.userId })).rejects.toMatchObject({ code: 'invalid_input' });
  expect((await pools.root.query(`select count(*)::int as n from hdk_article_versions where article_id = $1`, [articleId])).rows[0].n).toBe(2);
});

test('rollback that does not pass readiness changes nothing', async () => {
  // Первая версия со ссылкой на разрешённый тогда домен.
  const linked = doc({ type: 'paragraph', attrs: { id: 'plink00001' }, content: [{ type: 'text', text: 'см. справку', marks: [{ type: 'link', attrs: { href: 'https://smartup.uz/help' } }] }] }, step('step000001', 'Шаг'));
  const created = await createDraftArticle(author(), { summary: 'Ответ в одном предложении.', locale: 'ru', title: 'Ссылка', audience: 'clients', moduleId, doc: linked });
  const s = await state(created.number);
  await publishSolution(publisher(), { number: created.number, locale: 'ru', versionId: s.current.versionId, revision: s.current.revision, confirmFindings: false });
  await republish(created.number, 'Второй текст');
  // Домен убрали из списка: откат к первой версии не проходит готовность, как обычная публикация.
  await pools.root.query(`update hdc_settings set value = '[]' where code = 'kb.allowed_domains'`);
  const v1 = (await state(created.number)).versions.find((v) => v.number === 1)!;
  expect(await rollbackVersion(publisher(), { number: created.number, locale: 'ru', versionId: v1.versionId, followUpReviewerId: second() })).toEqual({ status: 'not_ready' });
  const versions = (await pools.root.query(`select number, state from hdk_article_versions where article_id = $1 order by number`, [created.articleId])).rows;
  expect(versions).toEqual([
    { number: 1, state: 'superseded' },
    { number: 2, state: 'published' },
  ]);
  expect(await audit('solution.rolled_back')).toEqual([]);
});

test('rollback by an author level is refused by code and database', async () => {
  const { number, articleId } = await published();
  await republish(number, 'Второй текст');
  const v1 = (await state(number)).versions.find((v) => v.number === 1)!;
  await expect(rollbackVersion(author(), { number, locale: 'ru', versionId: v1.versionId, followUpReviewerId: second() })).rejects.toMatchObject({ code: 'forbidden' });
  // База: автор (уровень 2) не делает версию опубликованной и не пишет копию для читателей.
  await expect(
    asActor(pools.app, f.l1.actor, (c) => c.query(`update hdk_article_versions set state = 'superseded' where article_id = $1 and state = 'published'`, [articleId])),
  ).resolves.toMatchObject({ rowCount: 0 });
  await expect(
    asActor(pools.app, f.l1.actor, (c) => c.query(`update hdk_published set title = 'Откат автором' where article_id = $1`, [articleId])),
  ).resolves.toMatchObject({ rowCount: 0 });
  expect((await state(number)).versions.map((v) => v.state)).toEqual(['published', 'superseded']);
});

test('summary and product version reach hdk_published and the help page', async () => {
  const { number, articleId } = await published({ summary: 'Остаток пересчитывается ночью. Утром он верный.', productVersion: '5.12.3' });
  const copy = (await pools.root.query(`select summary, product_version from hdk_published where article_id = $1`, [articleId])).rows[0];
  expect(copy).toEqual({ summary: 'Остаток пересчитывается ночью. Утром он верный.', product_version: '5.12.3' });
  const page = await clientSolutionPage(await clientCtx(f.aUser), { ref: String(number), locale: 'ru' });
  if (page?.kind !== 'solution') throw new Error('нет страницы');
  expect(page.solution.summary).toBe('Остаток пересчитывается ночью. Утром он верный.');
  expect(page.solution.productVersion).toBe('5.12.3');
  // Опубликованная версия не меняет полей: история.
  const v1 = (await state(number)).current.versionId;
  await expect(asActor(pools.app, publisher().actor, (c) => c.query(`update hdk_article_versions set summary = 'Другое' where version_id = $1`, [v1]))).rejects.toMatchObject({ code: '42501' });
  // Версия Smartup неверного вида не сохраняется.
  await expect(saveSolutionDraft(author(), { number, locale: 'ru', versionId: v1, revision: (await state(number)).current.revision, title: 'x', doc: V1, productVersion: 'v5' })).rejects.toMatchObject({ code: 'invalid_input' });
});

test('summary readiness: empty or three sentences close publishing (SUMMARY_REQUIRED)', async () => {
  // Решение владельца 0220, пункт 6: "Коротко" обязательно при публикации, пустое поле закрывает её.
  const created = await createDraftArticle(author(), { locale: 'ru', title: 'Остаток не списывается', audience: 'clients', moduleId, doc: V1 });
  const s = await state(created.number);
  const item = (review: typeof s.review) => review.readiness.extra?.find((e) => e.key === 'summary');
  expect(item(s.review)).toEqual({ key: 'summary', ok: false, blocking: true });
  expect(s.review.readiness.ready).toBe(false);
  expect((await publishSolution(publisher(), { number: created.number, locale: 'ru', versionId: s.current.versionId, revision: s.current.revision, confirmFindings: false })).status).toBe('not_ready');
  // Поле из одних пробелов тоже пустое.
  const blank = await saveSolutionDraft(author(), { number: created.number, locale: 'ru', versionId: s.current.versionId, revision: s.current.revision, title: 'Остаток не списывается', doc: V1, summary: '   ' });
  if (blank.status !== 'saved') throw new Error('не сохранено');
  expect(item(blank.review)).toEqual({ key: 'summary', ok: false, blocking: true });
  expect((await publishSolution(publisher(), { number: created.number, locale: 'ru', versionId: blank.versionId, revision: blank.revision, confirmFindings: false })).status).toBe('not_ready');
  const saved = await saveSolutionDraft(author(), { number: created.number, locale: 'ru', versionId: blank.versionId, revision: blank.revision, title: 'Остаток не списывается', doc: V1, summary: 'Раз. Два. Три.' });
  if (saved.status !== 'saved') throw new Error('не сохранено');
  expect(item(saved.review)).toEqual({ key: 'summary', ok: false, blocking: true });
  expect(saved.review.readiness.ready).toBe(false);
  const outcome = await publishSolution(publisher(), { number: created.number, locale: 'ru', versionId: saved.versionId, revision: saved.revision, confirmFindings: false });
  expect(outcome.status).toBe('not_ready');
  // Заполненное поле открывает публикацию.
  const filled = await saveSolutionDraft(author(), { number: created.number, locale: 'ru', versionId: saved.versionId, revision: saved.revision, title: 'Остаток не списывается', doc: V1, summary: 'Остаток пересчитывается ночью.' });
  if (filled.status !== 'saved') throw new Error('не сохранено');
  expect(item(filled.review)).toEqual({ key: 'summary', ok: true, blocking: false });
  expect((await publishSolution(publisher(), { number: created.number, locale: 'ru', versionId: filled.versionId, revision: filled.revision, confirmFindings: false })).status).toBe('published');

  // "Коротко" можно задать сразу при создании статьи; лишнее и длинное отклоняется схемой.
  const withSummary = await createDraftArticle(author(), { locale: 'ru', title: 'С полем сразу', audience: 'clients', moduleId, doc: V1, summary: '  Остаток пересчитывается ночью.  ' });
  const ready = await state(withSummary.number);
  expect(ready.current.summary).toBe('Остаток пересчитывается ночью.');
  expect(item(ready.review)).toEqual({ key: 'summary', ok: true, blocking: false });
  await expect(createDraftArticle(author(), { locale: 'ru', title: 'Длинное', audience: 'clients', moduleId, doc: V1, summary: 'я'.repeat(301) })).rejects.toMatchObject({ code: 'invalid_input' });
});

test('drafts from the system and the AI staff have no summary', async () => {
  const { articleId } = await published();
  // Система и AI-сотрудник не пишут поле "коротко" ни вставкой, ни правкой (KB-61, "утверждает человек").
  await expect(
    asActor(pools.app, system, (c) =>
      c.query(`insert into hdk_article_versions (article_id, locale, number, title, doc, summary) values ($1, 'en', 1, 'x', '{"version":1,"blocks":[]}', 'Machine summary')`, [articleId]),
    ),
  ).rejects.toMatchObject({ code: '42501' });
  const draft = await startEdit(author(), { number: (await pools.root.query(`select number from hdk_articles where article_id = $1`, [articleId])).rows[0].number, locale: 'ru' });
  if (!('versionId' in draft)) throw new Error('нет опубликованной');
  await expect(asActor(pools.app, system, (c) => c.query(`update hdk_article_versions set summary = 'Другое' where version_id = $1`, [draft.versionId]))).rejects.toMatchObject({ code: '42501' });
  // Текст черновика система менять может (машинный перевод), поле при этом не трогается.
  await expect(asActor(pools.app, system, (c) => c.query(`update hdk_article_versions set title = 'Машинный заголовок' where version_id = $1`, [draft.versionId]))).resolves.toMatchObject({ rowCount: 1 });
  // Черновик без поля, созданный системой, вставляется.
  await expect(
    asActor(pools.app, system, (c) => c.query(`insert into hdk_article_versions (article_id, locale, number, title, doc) values ($1, 'en', 1, 'x', '{"version":1,"blocks":[]}') returning summary`, [articleId])),
  ).resolves.toMatchObject({ rows: [{ summary: '' }] });
});

test('client reads zero rows of versions with summary', async () => {
  await published();
  for (const actor of [f.aUser.actor, { type: 'public' as const }]) {
    const rows = await asActor(pools.app, actor as never, (c) => c.query(`select summary from hdk_article_versions`));
    expect(rows.rowCount).toBe(0);
  }
});
