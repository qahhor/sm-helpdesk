import { cpSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

// Тест сносит схему и прогоняет все миграции заново: под нагрузкой 30 секунд не хватало (решение 0572).
vi.setConfig({ testTimeout: 120_000 });
import { withActor } from '@/db/with-actor';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import {
  addReviewComment,
  decideReview,
  rejectVersion,
  replyReviewComment,
  resolveReviewComment,
  reviewersFor,
  reviewOf,
  submitForReview,
  withdrawApproval,
} from '@/modules/hdk/api/approval';
import { saveSolutionDraft, solutionEditorState } from '@/modules/hdk/api/editor';
import { decideTx } from '@/modules/hdk/core/approval';
import { articleByNumberTx } from '@/modules/hdk/core/editor';
import { afterPublishTx, assertPublishAllowedTx } from '@/modules/hdk/core/flow';
import { MemoryJobQueue, setJobQueueForTests } from '@/modules/hdc/testing';
import { migrate } from '../../scripts/db/migrate.mjs';
import { staffCtx, staffWithRole } from './helpers/auth';
import { asActor, dropMigratedObjects, pools } from './helpers/db';

// Веха K2, задача 2 (KB-20, KB-43, UX-W-14; ТЗ 18.7 строки 4321-4334, 18.8 строки 4376-4377; решения 4-8 плана K2):
// рецензент, замечания к абзацу, шаги правила пространства. Права проверяет и код (точки входа api/approval.ts), и база
// (триггеры hdk_reviews, hdk_review_comments и версии); часть проверок здесь запросом напрямую в базу.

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
const audit = (action: string) => pools.root.query(`select actor_id, object_id, diff from hdc_audit_log where action = $1 order by created_on`, [action]).then((r) => r.rows);
const versionState = (versionId: string) => pools.root.query(`select state from hdk_article_versions where version_id = $1`, [versionId]).then((r) => r.rows[0].state as string);

/** Сотрудник роли с личным уровнем в пространствах (ролей с уровнем 3 до миграции 0163 нет). */
async function member(role: Parameters<typeof staffWithRole>[0], level?: number, spaces: string[] = ['help', 'clients', 'internal']): Promise<Member> {
  const m = await staffWithRole(role);
  if (level !== undefined) for (const code of spaces) await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, $3)`, [await spaceId(code), m.userId, level]);
  return m;
}

/** Готовый к проверке черновик автора в пространстве. */
async function draft(author: Member, spaceCode: 'help' | 'clients' | 'internal' = 'clients', title = 'Остаток не списывается') {
  const audience = spaceCode === 'internal' ? 'internal' : 'clients';
  const created = await createDraftArticle(staffCtx(author), { summary: 'Ответ в одном предложении.', locale: 'ru', title, audience, moduleId, spaceCode, doc: READY });
  const state = await solutionEditorState(staffCtx(author), { number: created.number });
  return { ...created, revision: state!.current.revision };
}

async function submit(author: Member, d: Awaited<ReturnType<typeof draft>>, reviewer: Member) {
  return submitForReview(staffCtx(author), { number: d.number, locale: 'ru', versionId: d.versionId, revision: d.revision, reviewerId: reviewer.userId });
}

test('review request goes to the chosen reviewer and is waiting for him', async () => {
  const author = await member('agent_l1');
  const reviewer = await member('agent_l1', 3);
  const d = await draft(author);
  // Выбрать можно только сотрудника с уровнем рецензента в пространстве статьи; автора при self_publish true тоже.
  const candidates = await reviewersFor(staffCtx(author), { number: d.number, step: 1 });
  expect(candidates.map((c) => c.userId)).toContain(reviewer.userId);
  expect(candidates.map((c) => c.userId)).not.toContain(author.userId);
  expect(await submit(author, d, reviewer)).toEqual({ status: 'in_review', round: 1 });
  expect(await versionState(d.versionId)).toBe('in_review');
  // Строка ждёт именно его: под актором рецензента база отдаёт её как ждущую.
  const waiting = await asActor(pools.app, reviewer.actor, (c) => c.query(`select version_id from hdk_reviews where reviewer_id = $1 and state = 'requested'`, [reviewer.userId]));
  expect(waiting.rows).toEqual([{ version_id: d.versionId }]);
  const view = await reviewOf(staffCtx(reviewer), { number: d.number });
  expect(view).toMatchObject({ state: 'in_review', round: 1, policy: { steps: 1, selfPublish: true } });
  expect(view!.reviews).toEqual([expect.objectContaining({ step: 1, state: 'requested', reviewerId: reviewer.userId, kind: 'step' })]);
  expect(await audit('kb.review_requested')).toEqual([expect.objectContaining({ actor_id: author.userId, object_id: d.articleId, diff: expect.objectContaining({ number: d.number, round: 1, step: 1 }) })]);
  // Текст на проверке не правится: сохранение черновика получает конфликт, текст в базе прежний.
  const saved = await saveSolutionDraft(staffCtx(author), { number: d.number, locale: 'ru', versionId: d.versionId, revision: d.revision, title: 'Подмена', doc: READY }).catch((e: { code?: string }) => ({ status: e.code }));
  expect(saved.status).toBe('conflict');
  expect((await pools.root.query(`select title from hdk_article_versions where version_id = $1`, [d.versionId])).rows[0].title).toBe('Остаток не списывается');
});

test('reviewer below level 3 cannot be chosen and cannot decide', async () => {
  const author = await member('agent_l1');
  // Читатель: личный уровень 1 (product по умолчанию с K2 рецензент "Для клиентов", ТЗ 18.5, решение 0211).
  const reader = await member('product', 1);
  const otherAuthor = await member('agent_l1');
  const d = await draft(author);
  for (const who of [reader, otherAuthor]) await expect(submit(author, d, who), `${who.actor.staffRole}`).rejects.toMatchObject({ code: 'invalid_input' });
  expect(await versionState(d.versionId)).toBe('draft');
  // В базе напрямую: запрос рецензенту ниже уровня 3 отклоняет триггер.
  await expect(
    asActor(pools.app, author.actor, (c) =>
      c.query(`insert into hdk_reviews (article_id, version_id, locale, reviewer_id, round, step) values ($1, $2, 'ru', $3, 1, 1)`, [d.articleId, d.versionId, reader.userId]),
    ),
  ).rejects.toThrow(/уровнем рецензента/);
  // Решить не назначенному или ниже уровня 3 нельзя ни кодом, ни базой.
  const reviewer = await member('agent_l1', 3);
  await submit(author, d, reviewer);
  const reviewId = (await reviewOf(staffCtx(author), { number: d.number }))!.reviews[0]!.reviewId;
  const bystander = await member('agent_l1', 3);
  for (const who of [author, bystander]) await expect(decideReview(staffCtx(who), { reviewId, decision: 'approve' })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(asActor(pools.app, bystander.actor, (c) => c.query(`update hdk_reviews set state = 'approved' where review_id = $1`, [reviewId]))).rejects.toThrow(/назначенный рецензент/);
  // Рецензент, у которого отняли уровень, тоже не решает.
  await pools.root.query(`update hdk_space_members set level = 2 where user_id = $1`, [reviewer.userId]);
  await expect(decideReview(staffCtx(reviewer), { reviewId, decision: 'approve' })).rejects.toMatchObject({ code: 'forbidden' });
  expect(await versionState(d.versionId)).toBe('in_review');
});

test('reviewer returns with a comment on a block, author sees it and resolves it', async () => {
  const author = await member('agent_l1');
  const reviewer = await member('agent_l1', 3);
  const d = await draft(author);
  await submit(author, d, reviewer);
  const comment = await addReviewComment(staffCtx(reviewer), { number: d.number, versionId: d.versionId, blockId: 'step000002', body: 'Уточните, какой документ проводить' });
  // Блока, которого нет в версии, замечание не касается.
  await expect(addReviewComment(staffCtx(reviewer), { number: d.number, versionId: d.versionId, blockId: 'nosuchblock', body: 'Нет блока' })).rejects.toMatchObject({ code: 'invalid_input' });
  // Замечание к абзацу пишет рецензент, а не автор.
  await expect(addReviewComment(staffCtx(author), { number: d.number, versionId: d.versionId, blockId: 'step000001', body: 'Сам себе' })).rejects.toMatchObject({ code: 'forbidden' });
  const reviewId = (await reviewOf(staffCtx(reviewer), { number: d.number }))!.reviews[0]!.reviewId;
  expect(await decideReview(staffCtx(reviewer), { reviewId, decision: 'return' })).toEqual({ state: 'draft' });
  expect(await versionState(d.versionId)).toBe('draft');
  // Автор видит открытое замечание у своего абзаца, отвечает и закрывает его.
  const seen = await reviewOf(staffCtx(author), { number: d.number });
  expect(seen!.comments).toEqual([expect.objectContaining({ commentId: comment.commentId, blockId: 'step000002', open: true, detached: false, replies: [] })]);
  await replyReviewComment(staffCtx(author), { number: d.number, commentId: comment.commentId, body: 'Документ "Приход"' });
  await resolveReviewComment(staffCtx(author), { number: d.number, commentId: comment.commentId });
  const after = await reviewOf(staffCtx(author), { number: d.number });
  expect(after!.comments).toEqual([expect.objectContaining({ open: false, replies: [expect.objectContaining({ body: 'Документ "Приход"', authorId: author.userId })] })]);
  // Текст замечания не меняется даже в базе напрямую; закрытое снова не открывается.
  await expect(asActor(pools.app, reviewer.actor, (c) => c.query(`update hdk_review_comments set body = 'Другое' where comment_id = $1`, [comment.commentId]))).rejects.toThrow(/не меняются/);
  await expect(asActor(pools.app, author.actor, (c) => c.query(`update hdk_review_comments set resolved_on = null, resolved_by = null where comment_id = $1`, [comment.commentId]))).rejects.toThrow(/открытое/);
  // Повторная отправка начинает новый раунд с шага 1; замечания прошлого раунда на месте.
  const state = await solutionEditorState(staffCtx(author), { number: d.number });
  expect(await submitForReview(staffCtx(author), { number: d.number, locale: 'ru', versionId: d.versionId, revision: state!.current.revision, reviewerId: reviewer.userId })).toEqual({
    status: 'in_review',
    round: 2,
  });
  expect((await reviewOf(staffCtx(reviewer), { number: d.number }))!.comments).toHaveLength(1);
});

test('return without an open comment and approval with an open comment are refused by the database', async () => {
  const author = await member('agent_l1');
  const reviewer = await member('agent_l1', 3);
  const d = await draft(author);
  await submit(author, d, reviewer);
  const reviewId = (await reviewOf(staffCtx(reviewer), { number: d.number }))!.reviews[0]!.reviewId;
  // Без замечаний вернуть нельзя: ни кодом, ни напрямую (ни решением рецензии, ни переходом версии).
  // Причина отказа своя у каждого условия (HDK1 У9): страница показывает, что исправить.
  await expect(decideReview(staffCtx(reviewer), { reviewId, decision: 'return' })).rejects.toMatchObject({ code: 'invalid_input', reason: 'no_open_comments' });
  await expect(asActor(pools.app, reviewer.actor, (c) => c.query(`update hdk_reviews set state = 'changes_requested' where review_id = $1`, [reviewId]))).rejects.toThrow(/открытым замечанием/);
  await expect(asActor(pools.app, reviewer.actor, (c) => c.query(`update hdk_article_versions set state = 'draft' where version_id = $1`, [d.versionId]))).rejects.toThrow(/открытом замечании/);
  // С открытым замечанием утвердить нельзя.
  await addReviewComment(staffCtx(reviewer), { number: d.number, versionId: d.versionId, blockId: 'pwhat00001', body: 'Опишите симптом точнее' });
  await expect(decideReview(staffCtx(reviewer), { reviewId, decision: 'approve' })).rejects.toMatchObject({ code: 'invalid_input', reason: 'open_comments' });
  await expect(asActor(pools.app, reviewer.actor, (c) => c.query(`update hdk_reviews set state = 'approved' where review_id = $1`, [reviewId]))).rejects.toThrow(/без открытых/);
  await expect(asActor(pools.app, reviewer.actor, (c) => c.query(`update hdk_article_versions set state = 'approved' where version_id = $1`, [d.versionId]))).rejects.toThrow(/все шаги/);
  expect(await versionState(d.versionId)).toBe('in_review');
});

test('comment on a block deleted during rework stays open and is marked detached', async () => {
  const author = await member('agent_l1');
  const reviewer = await member('agent_l1', 3);
  const d = await draft(author);
  await submit(author, d, reviewer);
  await addReviewComment(staffCtx(reviewer), { number: d.number, versionId: d.versionId, blockId: 'step000002', body: 'Этот шаг лишний' });
  const reviewId = (await reviewOf(staffCtx(reviewer), { number: d.number }))!.reviews[0]!.reviewId;
  await decideReview(staffCtx(reviewer), { reviewId, decision: 'return' });
  const state = await solutionEditorState(staffCtx(author), { number: d.number });
  const reworked = { version: 1 as const, blocks: READY.blocks.slice(0, 2) };
  expect(
    await saveSolutionDraft(staffCtx(author), { number: d.number, locale: 'ru', versionId: d.versionId, revision: state!.current.revision, title: 'Остаток не списывается', doc: reworked }),
  ).toMatchObject({ status: 'saved' });
  const view = await reviewOf(staffCtx(author), { number: d.number });
  expect(view!.comments).toEqual([expect.objectContaining({ blockId: 'step000002', open: true, detached: true })]);
  // Пока замечание открыто, утвердить повторно отправленную версию нельзя.
  const again = await solutionEditorState(staffCtx(author), { number: d.number });
  await submitForReview(staffCtx(author), { number: d.number, locale: 'ru', versionId: d.versionId, revision: again!.current.revision, reviewerId: reviewer.userId });
  const next = (await reviewOf(staffCtx(reviewer), { number: d.number }))!.reviews.find((r) => r.state === 'requested')!;
  await expect(decideReview(staffCtx(reviewer), { reviewId: next.reviewId, decision: 'approve' })).rejects.toMatchObject({ code: 'invalid_input' });
});

test('two-step Help policy needs both steps and the last by care', async () => {
  expect((await pools.root.query(`select approval_policy from hdk_spaces where code = 'help'`)).rows[0].approval_policy).toEqual({ steps: 2, self_publish: false, final_roles: ['care'] });
  const author = await member('agent_l1');
  const technical = await member('agent_l2', 3, ['help']);
  const care = await member('care');
  const otherL2 = await member('agent_l2');
  const d = await draft(author, 'help');
  // Шаг 1 ведёт рецензент технической точности; последнему шагу из ролей годится только care.
  expect((await reviewersFor(staffCtx(author), { number: d.number, step: 1 })).map((c) => c.userId)).toEqual(expect.arrayContaining([technical.userId, care.userId, otherL2.userId]));
  const finals = (await reviewersFor(staffCtx(author), { number: d.number, step: 2 })).map((c) => c.userId);
  expect(finals).toContain(care.userId);
  expect(finals).not.toContain(otherL2.userId);
  await submit(author, d, technical);
  const first = (await reviewOf(staffCtx(technical), { number: d.number }))!.reviews[0]!;
  // Утвердить шаг 1 без следующего рецензента нельзя; следующий из чужой роли отклоняется.
  await expect(decideReview(staffCtx(technical), { reviewId: first.reviewId, decision: 'approve' })).rejects.toMatchObject({ code: 'invalid_input', reason: 'next_reviewer' });
  await expect(decideReview(staffCtx(technical), { reviewId: first.reviewId, decision: 'approve', nextReviewerId: otherL2.userId })).rejects.toMatchObject({ code: 'invalid_input' });
  expect(await decideReview(staffCtx(technical), { reviewId: first.reviewId, decision: 'approve', nextReviewerId: care.userId })).toEqual({ state: 'in_review' });
  expect(await versionState(d.versionId)).toBe('in_review');
  const second = (await reviewOf(staffCtx(care), { number: d.number }))!.reviews.find((r) => r.step === 2)!;
  expect(second).toMatchObject({ state: 'requested', reviewerId: care.userId });
  // Последний шаг публичного пространства: отметка "нет данных клиентов" обязательна.
  await expect(decideReview(staffCtx(care), { reviewId: second.reviewId, decision: 'approve' })).rejects.toMatchObject({ code: 'invalid_input', reason: 'customer_data' });
  expect(await decideReview(staffCtx(care), { reviewId: second.reviewId, decision: 'approve', customerDataChecked: true })).toEqual({ state: 'approved' });
  expect(await versionState(d.versionId)).toBe('approved');
  expect((await audit('kb.review_approved')).map((r) => r.diff)).toEqual([expect.objectContaining({ step: 1, final: false }), expect.objectContaining({ step: 2, final: true })]);
});

test('author of the version cannot approve it when self_publish is false', async () => {
  // Автор с уровнем рецензента и выше в Справке: себя выбрать нельзя ни кодом, ни базой.
  const author = await member('care', 4, ['help']);
  const d = await draft(author, 'help');
  expect((await reviewersFor(staffCtx(author), { number: d.number, step: 1 })).map((c) => c.userId)).not.toContain(author.userId);
  await expect(submit(author, d, author)).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(
    asActor(pools.app, author.actor, (c) =>
      c.query(`insert into hdk_reviews (article_id, version_id, locale, reviewer_id, round, step) values ($1, $2, 'ru', $3, 1, 1)`, [d.articleId, d.versionId, author.userId]),
    ),
  ).rejects.toThrow(/не автор версии/);
  // Соавтор, который последним правил текст до отправки, тоже автор.
  const coauthor = await member('agent_l1', 3, ['help']);
  const state = await solutionEditorState(staffCtx(coauthor), { number: d.number });
  await saveSolutionDraft(staffCtx(coauthor), { number: d.number, locale: 'ru', versionId: d.versionId, revision: state!.current.revision, title: 'Правка соавтора', doc: READY });
  const fresh = await solutionEditorState(staffCtx(author), { number: d.number });
  // Пока соавтор держит черновик живой блокировкой, автор его не отправляет (находка B7, решение 0216).
  const reviewer = await member('agent_l1', 3, ['help']);
  await expect(
    submitForReview(staffCtx(author), { number: d.number, locale: 'ru', versionId: d.versionId, revision: fresh!.current.revision, reviewerId: reviewer.userId }),
  ).rejects.toMatchObject({ code: 'conflict' });
  await pools.root.query(`delete from hdk_draft_locks where article_id = $1`, [d.articleId]);
  await expect(
    submitForReview(staffCtx(author), { number: d.number, locale: 'ru', versionId: d.versionId, revision: fresh!.current.revision, reviewerId: coauthor.userId }),
  ).rejects.toMatchObject({ code: 'invalid_input' });
  // Утверждённую Справки публикует не автор: проверка публикации видит четыре глаза.
  const care = await member('care');
  await submitForReview(staffCtx(author), { number: d.number, locale: 'ru', versionId: d.versionId, revision: fresh!.current.revision, reviewerId: reviewer.userId });
  const first = (await reviewOf(staffCtx(reviewer), { number: d.number }))!.reviews[0]!;
  await decideReview(staffCtx(reviewer), { reviewId: first.reviewId, decision: 'approve', nextReviewerId: care.userId });
  const second = (await reviewOf(staffCtx(care), { number: d.number }))!.reviews.find((r) => r.step === 2)!;
  await decideReview(staffCtx(care), { reviewId: second.reviewId, decision: 'approve', customerDataChecked: true });
  const check = (who: Member) =>
    withActor(who.actor, async (tx) => {
      const article = (await articleByNumberTx(tx, d.number))!;
      return assertPublishAllowedTx(tx, article, { locale: 'ru', versionId: d.versionId });
    });
  expect(await check(author)).toEqual({ ok: false, reason: 'four_eyes' });
  expect(await check(care)).toEqual({ ok: true, mode: 'approved' });
  // И база: автор с уровнем публикующего не переводит утверждённую в опубликованные.
  await expect(asActor(pools.app, author.actor, (c) => c.query(`update hdk_article_versions set state = 'published' where version_id = $1`, [d.versionId]))).rejects.toThrow(/без второго человека/);
});

test('author withdraws approval and the version is a draft again', async () => {
  const author = await member('agent_l1');
  const reviewer = await member('agent_l1', 3);
  const d = await draft(author);
  await submit(author, d, reviewer);
  const reviewId = (await reviewOf(staffCtx(reviewer), { number: d.number }))!.reviews[0]!.reviewId;
  expect(await decideReview(staffCtx(reviewer), { reviewId, decision: 'approve' })).toEqual({ state: 'approved' });
  // Чужой автор утверждение не сбрасывает.
  const stranger = await member('agent_l1');
  await expect(withdrawApproval(staffCtx(stranger), { number: d.number, locale: 'ru', versionId: d.versionId })).rejects.toMatchObject({ code: 'forbidden' });
  await withdrawApproval(staffCtx(author), { number: d.number, locale: 'ru', versionId: d.versionId });
  expect(await versionState(d.versionId)).toBe('draft');
  expect((await reviewOf(staffCtx(author), { number: d.number }))!.reviews).toEqual([expect.objectContaining({ state: 'reset' })]);
  expect(await audit('kb.review_reset')).toHaveLength(1);
  // Автор отклоняет черновик: версия в истории, ждущие запросы отменены.
  await submit(author, { ...d, revision: (await solutionEditorState(staffCtx(author), { number: d.number }))!.current.revision }, reviewer);
  await expect(rejectVersion(staffCtx(author), { number: d.number, locale: 'ru', versionId: d.versionId })).rejects.toMatchObject({ code: 'forbidden' });
  const manager = await member('admin');
  await rejectVersion(staffCtx(manager), { number: d.number, locale: 'ru', versionId: d.versionId });
  expect(await versionState(d.versionId)).toBe('rejected');
  expect((await reviewOf(staffCtx(author), { number: d.number }))!.reviews.map((r) => r.state)).toEqual(['reset', 'cancelled']);
  expect(await audit('kb.version_rejected')).toHaveLength(1);
});

test('every decision writes an audit row in the same transaction (rollback leaves neither)', async () => {
  const author = await member('agent_l1');
  const reviewer = await member('agent_l1', 3);
  const d = await draft(author);
  await submit(author, d, reviewer);
  const reviewId = (await reviewOf(staffCtx(reviewer), { number: d.number }))!.reviews[0]!.reviewId;
  await expect(
    withActor(reviewer.actor, async (tx) => {
      await decideTx(tx, { reviewId, decision: 'approve', userId: reviewer.userId });
      throw new Error('откат после решения');
    }),
  ).rejects.toThrow(/откат/);
  expect(await versionState(d.versionId)).toBe('in_review');
  expect(await audit('kb.review_approved')).toEqual([]);
  expect((await pools.root.query(`select state from hdk_reviews where review_id = $1`, [reviewId])).rows[0].state).toBe('requested');
  await decideReview(staffCtx(reviewer), { reviewId, decision: 'approve' });
  expect(await audit('kb.review_approved')).toHaveLength(1);
});

test('one-step self publish is recorded as a self review after publication', async () => {
  const publisher = await member('agent_l2');
  const d = await draft(publisher, 'internal');
  await withActor(publisher.actor, async (tx) => {
    const article = (await articleByNumberTx(tx, d.number))!;
    expect(await assertPublishAllowedTx(tx, article, { locale: 'ru', versionId: d.versionId })).toEqual({ ok: true, mode: 'direct' });
    await tx.execute(sql`update hdk_article_versions set state = 'published' where version_id = ${d.versionId}::uuid`);
    await afterPublishTx(tx, article, { locale: 'ru', versionId: d.versionId, mode: 'direct', userId: publisher.userId });
  });
  const rows = (await pools.root.query(`select kind, state, reviewer_id from hdk_reviews where version_id = $1`, [d.versionId])).rows;
  expect(rows).toEqual([{ kind: 'self', state: 'approved', reviewer_id: publisher.userId }]);
  expect((await audit('kb.review_approved')).map((r) => r.diff)).toEqual([expect.objectContaining({ self: true })]);
});

// Свой предел: под нагрузкой полного прогона 21 с при пределе набора 30 с (план AU2, И3-4).
test('migration 0161 switches Help to two steps only where the manager left the K0 rule', async () => {
  const upTo = async (prefix: string): Promise<void> => {
    const dir = mkdtempSync(join(tmpdir(), 'hub-migrations-'));
    for (const name of readdirSync('drizzle').filter((file) => file.endsWith('.sql') && file < prefix)) cpSync(join('drizzle', name), join(dir, name));
    await migrate({ dir });
  };
  const policies = () => pools.root.query(`select code, approval_policy from hdk_spaces order by position, code`).then((r) => r.rows);
  // Правило K0 в Справке: становится двумя шагами с care на последнем; остальные пространства не меняются.
  await dropMigratedObjects();
  await upTo('0161');
  await migrate();
  expect(await policies()).toEqual([
    { code: 'help', approval_policy: { steps: 2, self_publish: false, final_roles: ['care'] } },
    { code: 'clients', approval_policy: { steps: 1, self_publish: true } },
    { code: 'internal', approval_policy: { steps: 1, self_publish: true } },
  ]);
  // Правило, которое управляющий уже поменял, миграция не трогает.
  await dropMigratedObjects();
  await upTo('0161');
  await pools.root.query(`update hdk_spaces set approval_policy = '{"steps": 3, "self_publish": false}' where code = 'help'`);
  await migrate();
  expect((await policies())[0]).toEqual({ code: 'help', approval_policy: { steps: 3, self_publish: false } });
  // Два полных прогона миграций: под нагрузкой дольше 30 с, а прерванный посреди миграций тест оставляет базу воркера
  // без таблиц, и падают все следующие файлы этого воркера.
}, 180_000);

test('an unrelated author cannot reply to a review comment, and nobody replies after the review', async () => {
  // Находка B8 (решение 0210, п. 12; решение 0216): отвечает автор версии или рецензент, пока версия на проверке или
  // возвращена.
  const author = await member('agent_l1');
  const reviewer = await member('agent_l1', 3);
  const other = await member('agent_l1');
  const d = await draft(author);
  await submit(author, d, reviewer);
  const comment = await addReviewComment(staffCtx(reviewer), { number: d.number, versionId: d.versionId, blockId: 'step000002', body: 'Уточните' });
  const reply = (who: Member, body: string) =>
    asActor(pools.app, who.actor, (c) => c.query(`insert into hdk_review_comments (article_id, version_id, locale, parent_id, body) values ($1, $2, 'ru', $3, $4)`, [d.articleId, d.versionId, comment.commentId, body]));
  await expect(reply(other, 'Ответ постороннего')).rejects.toMatchObject({ code: '42501' });
  await expect(replyReviewComment(staffCtx(other), { number: d.number, commentId: comment.commentId, body: 'Ответ постороннего' })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(reply(author, 'Ответ автора')).resolves.toMatchObject({ rowCount: 1 });
  await expect(reply(reviewer, 'Ответ рецензента')).resolves.toMatchObject({ rowCount: 1 });
  // Версия отклонена: ответов больше нет.
  await rejectVersion(staffCtx(await member('admin')), { number: d.number, locale: 'ru', versionId: d.versionId });
  await expect(reply(author, 'Поздний ответ')).rejects.toMatchObject({ code: '42501' });
});

test('only the version author or the requester cancels a review, and only with the version leaving review', async () => {
  // Находка B9 (решение 0216): посторонний автор ждущую рецензию не отменяет и утверждённую не сбрасывает; версия на
  // проверке не остаётся без рецензента.
  const author = await member('agent_l1');
  const reviewer = await member('agent_l1', 3);
  const other = await member('agent_l1');
  const d = await draft(author);
  await submit(author, d, reviewer);
  const cancel = (who: Member) => asActor(pools.app, who.actor, (c) => c.query(`update hdk_reviews set state = 'cancelled' where version_id = $1 and state = 'requested'`, [d.versionId]));
  await expect(cancel(other)).rejects.toMatchObject({ code: '42501' });
  await expect(cancel(author)).rejects.toMatchObject({ code: '42501' });
  expect(await versionState(d.versionId)).toBe('in_review');
  expect((await pools.root.query(`select state from hdk_reviews where version_id = $1`, [d.versionId])).rows).toEqual([{ state: 'requested' }]);
  const reviewId = (await reviewOf(staffCtx(reviewer), { number: d.number }))!.reviews[0]!.reviewId;
  await decideReview(staffCtx(reviewer), { reviewId, decision: 'approve' });
  await expect(asActor(pools.app, other.actor, (c) => c.query(`update hdk_reviews set state = 'reset' where review_id = $1`, [reviewId]))).rejects.toMatchObject({ code: '42501' });
  await expect(asActor(pools.app, author.actor, (c) => c.query(`update hdk_reviews set state = 'reset' where review_id = $1`, [reviewId]))).rejects.toMatchObject({ code: '42501' });
  expect(await versionState(d.versionId)).toBe('approved');
  // Точкой входа автор сбрасывает утверждение вместе с возвратом версии в черновик.
  await withdrawApproval(staffCtx(author), { number: d.number, locale: 'ru', versionId: d.versionId });
  expect(await versionState(d.versionId)).toBe('draft');
});
