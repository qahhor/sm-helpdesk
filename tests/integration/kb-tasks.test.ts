import { afterEach, beforeEach, expect, test } from 'vitest';
import { addReviewComment, decideReview, reviewOf, submitForReview } from '@/modules/hdk/api/approval';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { solutionEditorState } from '@/modules/hdk/api/editor';
import { reviewPage } from '@/modules/hdk/api/review-page';
import { myTasks } from '@/modules/hdk/api/tasks';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';

// Веха K2, задача 7 (UX-W-10, KB-20; ТЗ 18.6 SK1 шаг 4, 18.11 строка 4870; решение 18 плана K2): "Мои задачи" строится
// запросом из рецензий, состояний версий и счётчиков статьи, только по видимым пространствам; данные страницы рецензии.

type Member = Awaited<ReturnType<typeof staffWithRole>>;

const p = (id: string, text: string) => ({ type: 'paragraph' as const, attrs: { id }, content: [{ type: 'text' as const, text }] });
const step = (id: string, text: string) => ({ type: 'step' as const, attrs: { id }, content: [p(`${id}p`, text)] });
const READY = { version: 1 as const, blocks: [p('pwhat00001', 'Остаток не списывается при проведении'), step('step000001', 'Откройте раздел Склад'), step('step000002', 'Проведите документ')] };

let moduleId: string;
beforeEach(async () => {
  setJobQueueForTests(new MemoryJobQueue());
  moduleId = (await pools.root.query(`insert into hdr_product_modules (code, name) values ('warehouse', '{"ru": "Склад"}') returning module_id`)).rows[0].module_id as string;
  await pools.root.query(`delete from hdc_settings where code = 'kb.allowed_domains'`);
});
afterEach(() => setJobQueueForTests(null));

const spaceId = async (code: string) => (await pools.root.query(`select space_id from hdk_spaces where code = $1`, [code])).rows[0].space_id as string;

async function member(role: Parameters<typeof staffWithRole>[0], levels: Record<string, number> = {}): Promise<Member> {
  const m = await staffWithRole(role);
  for (const [code, level] of Object.entries(levels)) await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, $3)`, [await spaceId(code), m.userId, level]);
  return m;
}

async function draft(author: Member, title: string) {
  const created = await createDraftArticle(staffCtx(author), { summary: 'Ответ в одном предложении.', locale: 'ru', title, audience: 'clients', moduleId, spaceCode: 'clients', doc: READY });
  const state = await solutionEditorState(staffCtx(author), { number: created.number });
  return { ...created, revision: state!.current.revision };
}

const numbers = (rows: { number: number }[]) => rows.map((row) => row.number);

test('my tasks shows waiting for my review, returned to me and my drafts', async () => {
  const author = await member('agent_l1');
  const reviewer = await member('agent_l1', { clients: 3 });
  const d1 = await draft(author, 'Остаток не списывается');
  const d2 = await draft(author, 'Не печатается накладная');
  await submitForReview(staffCtx(author), { number: d1.number, locale: 'ru', versionId: d1.versionId, revision: d1.revision, reviewerId: reviewer.userId });
  const forReviewer = await myTasks(staffCtx(reviewer));
  expect(forReviewer.waitingReview).toEqual([expect.objectContaining({ number: d1.number, title: 'Остаток не списывается', locale: 'ru', step: 1, steps: 1 })]);
  expect(forReviewer.drafts).toEqual([]);
  expect(numbers((await myTasks(staffCtx(reviewer), { q: 'СПИСЫВ остат', locale: 'ru' })).waitingReview)).toEqual([d1.number]);
  expect((await myTasks(staffCtx(reviewer), { q: 'СПИСЫВ остат', locale: 'uz' })).waitingReview).toEqual([]);
  expect((await myTasks(staffCtx(reviewer), { q: '%' })).waitingReview).toEqual([]);
  expect(numbers((await myTasks(staffCtx(author), { q: '#' + d2.number })).drafts)).toEqual([d2.number]);
  expect((await myTasks(staffCtx(reviewer), { q: '#' + d2.number })).drafts).toEqual([]);
  // У автора на проверке: не черновик и не возврат.
  let forAuthor = await myTasks(staffCtx(author));
  expect(numbers(forAuthor.drafts)).toEqual([d2.number]);
  expect(forAuthor.returned).toEqual([]);
  // Замечание к абзацу и возврат: статья у автора в "Возвращены мне" с числом открытых замечаний, не в черновиках.
  await addReviewComment(staffCtx(reviewer), { number: d1.number, versionId: d1.versionId, blockId: 'step000002', body: 'Какой документ?' });
  const reviewId = (await reviewOf(staffCtx(reviewer), { number: d1.number }))!.reviews[0]!.reviewId;
  await decideReview(staffCtx(reviewer), { reviewId, decision: 'return' });
  forAuthor = await myTasks(staffCtx(author));
  expect(forAuthor.returned).toEqual([expect.objectContaining({ number: d1.number, openComments: 1 })]);
  expect(numbers(forAuthor.drafts)).toEqual([d2.number]);
  expect((await myTasks(staffCtx(reviewer))).waitingReview).toEqual([]);
});

test('waiting for publication is shown to a publisher of the space only', async () => {
  const author = await member('agent_l1');
  const reviewer = await member('agent_l1', { clients: 3 });
  const publisher = await member('agent_l2');
  const d = await draft(author, 'Остаток не списывается');
  await submitForReview(staffCtx(author), { number: d.number, locale: 'ru', versionId: d.versionId, revision: d.revision, reviewerId: reviewer.userId });
  const reviewId = (await reviewOf(staffCtx(reviewer), { number: d.number }))!.reviews[0]!.reviewId;
  await decideReview(staffCtx(reviewer), { reviewId, decision: 'approve' });
  expect(numbers((await myTasks(staffCtx(publisher))).waitingPublish)).toEqual([d.number]);
  for (const who of [author, reviewer]) expect((await myTasks(staffCtx(who))).waitingPublish, who.actor.staffRole).toEqual([]);
});

test('tasks come from visible spaces only and outcomes review stays as in stage 1', async () => {
  const author = await member('agent_l1');
  const reviewer = await member('agent_l1', { clients: 3 });
  const d = await draft(author, 'Остаток не списывается');
  await submitForReview(staffCtx(author), { number: d.number, locale: 'ru', versionId: d.versionId, revision: d.revision, reviewerId: reviewer.userId });
  // Рецензент потерял доступ к пространству: его задача там не видна (база, а не фильтр страницы).
  await pools.root.query(`update hdk_space_members set level = 0 where user_id = $1`, [reviewer.userId]);
  expect((await myTasks(staffCtx(reviewer))).waitingReview).toEqual([]);
  // "На пересмотре по исходам" (FR-SOL-19): "не помогло" больше 40% при 10 исходах и больше.
  const outcomes = await draft(author, 'Не печатается накладная');
  await pools.root.query(`update hdk_articles set helped_count = 2, not_helped_count = 10 where number = $1`, [outcomes.number]);
  expect(numbers((await myTasks(staffCtx(author))).outcomes)).toEqual([outcomes.number]);
});

test('review page data shows the changed blocks against the published version and who may act', async () => {
  const author = await member('agent_l1');
  const reviewer = await member('agent_l1', { clients: 3 });
  const d = await draft(author, 'Остаток не списывается');
  await submitForReview(staffCtx(author), { number: d.number, locale: 'ru', versionId: d.versionId, revision: d.revision, reviewerId: reviewer.userId });
  const forReviewer = await reviewPage(staffCtx(reviewer), { number: d.number });
  // Опубликованной версии нет: все блоки новые.
  expect(forReviewer).toMatchObject({ number: d.number, spaceCode: 'clients', level: 3, isAuthor: false, canComment: true, base: null });
  expect(forReviewer!.changedBlockIds).toEqual(['pwhat00001', 'step000001', 'step000002']);
  expect(forReviewer!.myReview).toMatchObject({ step: 1, last: true });
  const forAuthor = await reviewPage(staffCtx(author), { number: d.number });
  expect(forAuthor).toMatchObject({ isAuthor: true, canComment: false, myReview: null });
  // Статьи, которой не видно, нет.
  const outsider = await member('agent_l1', { clients: 0 });
  expect(await reviewPage(staffCtx(outsider), { number: d.number })).toBeNull();
});
