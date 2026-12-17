import { afterEach, beforeEach, expect, test } from 'vitest';
import { setLogSinkForTests } from '@/lib/log';
import { randomUUID } from 'node:crypto';
import { createStubSearch, MemoryJobQueue, setJobQueueForTests, setSearchForTests, setSearchKeysForTests } from '@/modules/hdc/testing';
import { searchKbAs } from '@/modules/hdk/api/kb-search';
import { archiveSolution } from '@/modules/hdk/api/publish';
import { saveSpace } from '@/modules/hdk/api/spaces';
import { decideReview, rejectVersion, reviewOf, submitForReview } from '@/modules/hdk/api/approval';
import { solutionEditorState } from '@/modules/hdk/api/editor';
import { requestMachineTranslation, startManualTranslation } from '@/modules/hdk/api/translations';
import { withActor } from '@/db/with-actor';
import { articleByIdTx, writeMachineTranslationTx } from '@/modules/hdk/core/translations';
import { staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';
import { approve, audit, draft, editPublished, member, publish, revisionOf, versionState, writeSummary } from './helpers/kb-flow';

// План HDK2 (разбор hdk2-improve.md, решение 0567): правила публикации и согласования второго круга.

let moduleId: string;
beforeEach(async () => {
  setLogSinkForTests(() => undefined);
  setJobQueueForTests(new MemoryJobQueue());
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('warehouse', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
});
afterEach(() => {
  setLogSinkForTests(null);
  setJobQueueForTests(null);
});

const policyOf = (code: string) => pools.root.query(`select approval_policy from hdk_spaces where code = $1`, [code]).then((r) => r.rows[0].approval_policy as unknown);
const articleStatus = (articleId: string) => pools.root.query(`select status from hdk_articles where article_id = $1`, [articleId]).then((r) => r.rows[0].status as string);
const reviewStates = (versionId: string) => pools.root.query(`select state from hdk_reviews where version_id = $1 order by created_on`, [versionId]).then((r) => r.rows.map((row) => row.state as string));
const HELP_POLICY = { steps: 2, self_publish: false, final_roles: ['care'] };

test('Б12: a new public space and a space widened to public get the Help approval policy', async () => {
  const admin = staffCtx(await staffWithRole('admin'));
  await saveSpace(admin, { code: 'partners', names: { ru: 'Партнёры' }, maxAudience: 'public' });
  expect(await policyOf('partners')).toEqual(HELP_POLICY);
  // Закрытое пространство: прежнее правило "один шаг, автор публикует сам".
  await saveSpace(admin, { code: 'team', names: { ru: 'Команда' }, maxAudience: 'clients' });
  expect(await policyOf('team')).toEqual({ steps: 1, self_publish: true });
  // Расширение до public без явного правила: правило Справки вместо самопубликации.
  await saveSpace(admin, { code: 'team', names: { ru: 'Команда' }, maxAudience: 'public' });
  expect(await policyOf('team')).toEqual(HELP_POLICY);
  // Явное правило из формы остаётся главным.
  await saveSpace(admin, { code: 'extra', names: { ru: 'Ещё' }, maxAudience: 'public', approvalPolicy: { steps: 3, selfPublish: false, finalRoles: ['care', 'admin'] } });
  expect(await policyOf('extra')).toEqual({ steps: 3, self_publish: false, final_roles: ['care', 'admin'] });
  // Публичное пространство со строгим правилом при правке названия правило не теряет.
  await saveSpace(admin, { code: 'partners', names: { ru: 'Партнёры и друзья' }, maxAudience: 'public' });
  expect(await policyOf('partners')).toEqual(HELP_POLICY);
});

test('Б13: archive sends approved and in-review versions back to draft, the article stays archived', async () => {
  const publisher = await member('agent_l2');
  const reviewer = await member('agent_l1', 3);
  const d = await draft(publisher, moduleId, 'clients');
  expect(await publish(publisher, d, d.versionId)).toMatchObject({ status: 'published' });
  // Утверждённая правка опубликованной статьи.
  const approved = await editPublished(publisher, d, 'Остаток списывается после проведения');
  await approve(publisher, d, approved, { first: reviewer });
  expect(await versionState(approved)).toBe('approved');

  await archiveSolution(staffCtx(publisher), { number: d.number });
  expect(await articleStatus(d.articleId)).toBe('archived');
  expect(await versionState(approved)).toBe('draft');
  expect(await reviewStates(approved)).toEqual(['reset']);
  expect((await audit('kb.review_reset')).map((r) => r.diff)).toContainEqual(expect.objectContaining({ number: d.number, reason: 'archived' }));
  // Вернуть статью из архива можно только явным "Вернуть из архива" из черновика (решение 11), не прежним утверждением.
});

test('Б13: archive cancels pending review requests of a version in review', async () => {
  const publisher = await member('agent_l2');
  const reviewer = await member('agent_l1', 3);
  const d = await draft(publisher, moduleId, 'clients');
  expect(await publish(publisher, d, d.versionId)).toMatchObject({ status: 'published' });
  const pending = await editPublished(publisher, d, 'Остаток списывается после проведения');
  const submitted = await submitForReview(staffCtx(publisher), { number: d.number, locale: 'ru', versionId: pending, revision: await revisionOf(pending), reviewerId: reviewer.userId });
  expect(submitted.status).toBe('in_review');

  await archiveSolution(staffCtx(publisher), { number: d.number });
  expect(await versionState(pending)).toBe('draft');
  expect(await reviewStates(pending)).toEqual(['cancelled']);
});

/** Опубликованная русская статья "Для клиентов" и черновик перевода на узбекский, начатый вручную. */
async function withUzDraft() {
  const publisher = await member('agent_l2');
  const d = await draft(publisher, moduleId, 'clients');
  expect(await publish(publisher, d, d.versionId)).toMatchObject({ status: 'published' });
  expect(await startManualTranslation(staffCtx(publisher), { number: d.number, locale: 'uz' })).toBe('started');
  const uz = await solutionEditorState(staffCtx(publisher), { number: d.number, locale: 'uz' });
  return { publisher, d, uz: uz!.current };
}
const aiStatus = (articleId: string, locale: string) =>
  pools.root.query(`select ai_status from hdk_article_translations where article_id = $1 and locale = $2`, [articleId, locale]).then((r) => r.rows[0]?.ai_status as string | null);
const lockFor = (articleId: string, locale: string, userId: string) =>
  pools.root.query(`insert into hdk_draft_locks (article_id, locale, user_id, locked_on, expires_at) values ($1, $2, $3, now(), now() + interval '10 minutes')`, [articleId, locale, userId]);

test('Б14: a translation draft is not sent to review, the review page does not offer it', async () => {
  const { publisher, d, uz } = await withUzDraft();
  const reviewer = await member('agent_l1', 3);
  const outcome = await submitForReview(staffCtx(publisher), { number: d.number, locale: 'uz', versionId: uz.versionId, revision: uz.revision, reviewerId: reviewer.userId });
  expect(outcome).toEqual({ status: 'conflict' });
  expect(await versionState(uz.versionId)).toBe('draft');
});

test('Б14: machine translation does not report ready when the language version is not a draft', async () => {
  const { publisher, d } = await withUzDraft();
  // Черновик перевода опубликован, пока модель переводила: строка языка ещё указывает на него.
  const saved = await writeSummary(staffCtx(publisher), d.number, 'uz', 'Qisqacha javob.');
  expect(await publish(publisher, { ...d, versionId: saved.versionId }, saved.versionId, { locale: 'uz' })).toMatchObject({ status: 'published' });
  await pools.root.query(`update hdk_article_translations set draft_version_id = $1, ai_status = 'pending' where article_id = $2 and locale = 'uz'`, [saved.versionId, d.articleId]);
  const system = { type: 'system', job: 'kb.translate' } as const;
  const article = await withActor(system, (tx) => articleByIdTx(tx, d.articleId));
  await withActor(system, (tx) => writeMachineTranslationTx(tx, article!, 'uz', { title: 'Qoldiq', doc: { version: 1, blocks: [] } as never, sourceVersionId: d.versionId }));
  expect(await aiStatus(d.articleId, 'uz')).toBe('skipped');
});

test('Б16: "translate with AI again" does not replace a draft another employee is editing', async () => {
  const { publisher, d } = await withUzDraft();
  const editor = await member('agent_l1');
  await lockFor(d.articleId, 'uz', editor.userId);
  await expect(requestMachineTranslation(staffCtx(publisher), { number: d.number, locale: 'uz' })).rejects.toMatchObject({ code: 'conflict' });
  // Своя блокировка не мешает.
  await pools.root.query(`delete from hdk_draft_locks where article_id = $1`, [d.articleId]);
  await lockFor(d.articleId, 'uz', publisher.userId);
  expect(await requestMachineTranslation(staffCtx(publisher), { number: d.number, locale: 'uz' })).toBe('started');
  // Пока модель переводила, черновик взял другой сотрудник: задача его текст не заменяет.
  await pools.root.query(`delete from hdk_draft_locks where article_id = $1`, [d.articleId]);
  await lockFor(d.articleId, 'uz', editor.userId);
  const system = { type: 'system', job: 'kb.translate' } as const;
  const article = await withActor(system, (tx) => articleByIdTx(tx, d.articleId));
  const before = await pools.root.query(`select title from hdk_article_versions where article_id = $1 and locale = 'uz' and state = 'draft'`, [d.articleId]);
  await withActor(system, (tx) => writeMachineTranslationTx(tx, article!, 'uz', { title: 'Qoldiq', doc: { version: 1, blocks: [] } as never, sourceVersionId: d.versionId }, { requestedBy: publisher.userId }));
  const after = await pools.root.query(`select title from hdk_article_versions where article_id = $1 and locale = 'uz' and state = 'draft'`, [d.articleId]);
  expect(after.rows).toEqual(before.rows);
  expect(await aiStatus(d.articleId, 'uz')).toBe('skipped');
});

test('Б19: simultaneous approve and reject of one version do not deadlock', async () => {
  const author = await member('agent_l1');
  const reviewer = await member('agent_l1', 3);
  const manager = await member('agent_l2', 5);
  for (let round = 0; round < 6; round++) {
    const d = await draft(author, moduleId, 'clients', `Остаток не списывается ${round}`);
    const submitted = await submitForReview(staffCtx(author), { number: d.number, locale: 'ru', versionId: d.versionId, revision: await revisionOf(d.versionId), reviewerId: reviewer.userId });
    expect(submitted.status).toBe('in_review');
    const pending = (await reviewOf(staffCtx(reviewer), { number: d.number }))!.reviews.find((r) => r.state === 'requested')!;
    const results = await Promise.allSettled([
      decideReview(staffCtx(reviewer), { reviewId: pending.reviewId, decision: 'approve' }),
      rejectVersion(staffCtx(manager), { number: d.number, locale: 'ru', versionId: d.versionId }),
    ]);
    // Один из двух проходит, второй получает понятный отказ, а не ошибку базы.
    for (const r of results) if (r.status === 'rejected') expect(r.reason).toMatchObject({ code: expect.stringMatching(/^(conflict|forbidden|not_found)$/) });
    expect(results.some((r) => r.status === 'fulfilled')).toBe(true);
  }
});

test('Б17: Typesense words of a help site search only its spaces, the main help excludes help sites', async () => {
  const stub = createStubSearch();
  const filters: string[] = [];
  setSearchForTests({
    ...stub,
    searchIds: (scope, searches, opts) => {
      filters.push(...searches.map((spec) => spec.filterBy ?? ''));
      return stub.searchIds(scope, searches, opts);
    },
  });
  setSearchKeysForTests({ client: 'stub-client-search-key', staff: 'stub-staff-search-key' });
  try {
    const site = randomUUID();
    const other = randomUUID();
    await searchKbAs({ type: 'public' }, { text: 'печать накладной', locale: 'ru', spaces: { only: [site] } });
    expect(filters.length).toBeGreaterThan(0);
    for (const filter of filters) expect(filter).toContain(`space_id:=[${site}]`);
    filters.length = 0;
    await searchKbAs({ type: 'public' }, { text: 'печать накладной', locale: 'ru', spaces: { except: [site, other] } });
    expect(filters.length).toBeGreaterThan(0);
    for (const filter of filters) expect(filter).toContain(`space_id:!=[${site},${other}]`);
  } finally {
    setSearchForTests(null);
  }
});

test('HDK2 К23: неверные данные задачи не повторяются, а дают событие; лента релизов на длинном названии без 500', async () => {
  const { runTranslationJob, runDraftJob } = await import('@/modules/hdk/api/ai-jobs');
  const { runArticleDraftJob } = await import('@/modules/hdk/api/draft-jobs');
  const { runLinkJob } = await import('@/modules/hdk/api/link-checks');
  const { runQualityJob } = await import('@/modules/hdk/api/quality-jobs');
  const { runIndexJob } = await import('@/modules/hdk/api/search-jobs');
  const { publicReleaseFeed } = await import('@/modules/hdk/api/public');
  const system = { type: 'system', job: 'kb.test' } as const;
  const events: { event: string; fields?: Record<string, unknown> }[] = [];
  setLogSinkForTests((_level, event, fields) => events.push({ event, fields }));
  try {
    await expect(runTranslationJob(system, { articleId: 'x' })).resolves.toBeUndefined();
    await expect(runDraftJob(system, {})).resolves.toBeUndefined();
    await expect(runArticleDraftJob(system, null)).resolves.toBeUndefined();
    await expect(runLinkJob(system, { versionId: 1 })).resolves.toEqual({ checked: 0, broken: 0 });
    await expect(runQualityJob(system, {})).resolves.toBeUndefined();
    await expect(runIndexJob(system, { articleId: 'x' })).resolves.toEqual({ indexed: 0, removed: 0, embedded: 0 });
    expect(events.filter((e) => e.event === 'kb.job_invalid').map((e) => e.fields?.job)).toEqual(['kb.translate', 'kb.draft', 'kb.article_draft', 'kb.links', 'kb.quality', 'kb.index']);
    const response = await publicReleaseFeed({ locale: 'ru' }, { title: 'Я'.repeat(300), description: '' });
    expect(response.status).toBe(404);
  } finally {
    setLogSinkForTests(null);
  }
});

test('HDK2 К17: ai_status pending без изменений дольше часа обход переводит в failed с событием', async () => {
  const { sweepStaleAi } = await import('@/modules/hdk/api/ai-sweep');
  const { publisher, d } = await withUzDraft();
  // Очередь недоступна: enqueue глотает сбой, ai_status остаётся pending, задачи нет.
  setJobQueueForTests({ send: async () => { throw new Error('queue down'); } });
  expect(await requestMachineTranslation(staffCtx(publisher), { number: d.number, locale: 'uz' })).toBe('started');
  expect(await aiStatus(d.articleId, 'uz')).toBe('pending');
  const system = { type: 'system', job: 'kb.ai_pending' } as const;
  const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);
  const events: { event: string; fields?: Record<string, unknown> }[] = [];
  setLogSinkForTests((_level, event, fields) => events.push({ event, fields }));
  expect(await sweepStaleAi(system, later(30))).toEqual({ failed: 0 });
  expect(await aiStatus(d.articleId, 'uz')).toBe('pending');
  expect(await sweepStaleAi(system, later(61))).toEqual({ failed: 1 });
  expect(await aiStatus(d.articleId, 'uz')).toBe('failed');
  expect(events.filter((e) => e.event === 'kb.ai_pending_stale')).toEqual([{ event: 'kb.ai_pending_stale', fields: { failed: 1 } }]);
});
