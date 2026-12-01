import { createDraftArticle } from '@/modules/hdk/api/articles';
import { decideReview, reviewOf, submitForReview } from '@/modules/hdk/api/approval';
import { saveSolutionDraft, solutionEditorState } from '@/modules/hdk/api/editor';
import { publishSolution } from '@/modules/hdk/api/publish';
import { blockReviewOf, decideBlockReview, requestBlockReview } from '@/modules/hdk/api/reusable-reviews';
import { staffCtx, staffWithRole } from './auth';
import { pools } from './db';

// Общие шаги согласования для тестов потока В вехи K2 (задачи 4 и 5): черновик в пространстве, проверка по правилу
// Справки и "Для клиентов", публикация. Только через точки входа api, как экраны.

export type Member = Awaited<ReturnType<typeof staffWithRole>>;
export type Draft = { articleId: string; number: number; versionId: string };

const p = (id: string, text: string) => ({ type: 'paragraph' as const, attrs: { id }, content: [{ type: 'text' as const, text }] });
const step = (id: string, text: string) => ({ type: 'step' as const, attrs: { id }, content: [p(`${id}p`, text)] });
export const READY = { version: 1 as const, blocks: [p('pwhat00001', 'Остаток не списывается при проведении'), step('step000001', 'Откройте раздел Склад'), step('step000002', 'Проведите документ')] };

export const spaceId = async (code: string) => (await pools.root.query(`select space_id from hdk_spaces where code = $1`, [code])).rows[0].space_id as string;
export const audit = (action: string) => pools.root.query(`select actor_id, object_id, diff from hdc_audit_log where action = $1 order by created_on`, [action]).then((r) => r.rows);
export const versionState = (versionId: string) => pools.root.query(`select state from hdk_article_versions where version_id = $1`, [versionId]).then((r) => r.rows[0].state as string);
export const revisionOf = (versionId: string) => pools.root.query(`select modified_on::text as r from hdk_article_versions where version_id = $1`, [versionId]).then((r) => r.rows[0].r as string);
export const copies = (articleId: string) =>
  pools.root.query(`select locale, audience, title from hdk_published where article_id = $1 order by locale`, [articleId]).then((r) => r.rows as { locale: string; audience: string; title: string }[]);

/** Сотрудник роли с личным уровнем в пространствах (ролей с уровнем 3 до миграции 0163 нет). */
export async function member(role: Parameters<typeof staffWithRole>[0], level?: number, spaces: string[] = ['help', 'clients', 'internal']): Promise<Member> {
  const m = await staffWithRole(role);
  if (level !== undefined) for (const code of spaces) await pools.root.query(`insert into hdk_space_members (space_id, user_id, level) values ($1, $2, $3)`, [await spaceId(code), m.userId, level]);
  return m;
}

/** Готовый к проверке черновик автора в пространстве. */
export async function draft(author: Member, moduleId: string, spaceCode: 'help' | 'clients' | 'internal' = 'clients', title = 'Остаток не списывается'): Promise<Draft> {
  const audience = spaceCode === 'internal' ? 'internal' : 'clients';
  return createDraftArticle(staffCtx(author), { summary: 'Ответ в одном предложении.', locale: 'ru', title, audience, moduleId, spaceCode, doc: READY });
}

/** Новый черновик поверх опубликованной версии языка (правка опубликованной статьи). */
export async function editPublished(editor: Member, d: Draft, title: string): Promise<string> {
  const state = await solutionEditorState(staffCtx(editor), { number: d.number });
  const saved = await saveSolutionDraft(staffCtx(editor), { number: d.number, locale: 'ru', versionId: state!.current.versionId, revision: state!.current.revision, title, doc: READY });
  if (saved.status !== 'saved') throw new Error('черновик не сохранён');
  return saved.versionId;
}

/** Проверка по правилу пространства статьи до утверждённой: шаг 1 reviewer, в Справке шаг 2 care с отметкой. */
export async function approve(author: Member, d: Draft, versionId: string, reviewers: { first: Member; final?: Member }): Promise<void> {
  const submitted = await submitForReview(staffCtx(author), { number: d.number, locale: 'ru', versionId, revision: await revisionOf(versionId), reviewerId: reviewers.first.userId });
  if (submitted.status !== 'in_review') throw new Error(`на проверку не ушла: ${submitted.status}`);
  const first = (await reviewOf(staffCtx(reviewers.first), { number: d.number }))!.reviews.find((r) => r.state === 'requested')!;
  if (!reviewers.final) {
    await decideReview(staffCtx(reviewers.first), { reviewId: first.reviewId, decision: 'approve' });
    return;
  }
  await decideReview(staffCtx(reviewers.first), { reviewId: first.reviewId, decision: 'approve', nextReviewerId: reviewers.final.userId });
  const second = (await reviewOf(staffCtx(reviewers.final), { number: d.number }))!.reviews.find((r) => r.state === 'requested')!;
  await decideReview(staffCtx(reviewers.final), { reviewId: second.reviewId, decision: 'approve', customerDataChecked: true });
}

/**
 * "Коротко" пишет только человек (KB-61; решение владельца 0220, пункт 6; решение 0209): сотрудник дописывает поле в
 * черновик модели, перевода или кандидата перед публикацией. Текст и документ черновика не меняются.
 */
export async function writeSummary(ctx: ReturnType<typeof staffCtx>, number: number, locale: 'ru' | 'uz' | 'en' = 'ru', summary = 'Ответ в одном предложении.') {
  const state = await solutionEditorState(ctx, { number, locale });
  if (!state) throw new Error('нет черновика');
  const saved = await saveSolutionDraft(ctx, { number, locale, versionId: state.current.versionId, revision: state.current.revision, title: state.current.title, doc: state.current.doc, summary });
  if (saved.status !== 'saved') throw new Error(`"Коротко" не сохранено: ${saved.status}`);
  return saved;
}

/** Публикация версии точкой входа с текущей версией строки. */
export async function publish(who: Member, d: Draft, versionId: string, extra: Record<string, unknown> = {}) {
  return publishSolution(staffCtx(who), { number: d.number, locale: 'ru', versionId, revision: await revisionOf(versionId), confirmFindings: false, ...extra });
}

/**
 * Оба шага правила Справки для черновика блока публичной статьи (W15, строка A2.1; решение 0225): рецензент
 * технической точности, затем Customer Care с отметкой "нет данных клиентов". После этого блок публикует не автор.
 */
export async function approveBlock(blockId: string, author: Member, tech: Member, care: Member, locale: 'ru' | 'uz' | 'en' = 'ru'): Promise<void> {
  const pending = async (who: Member) => (await blockReviewOf(staffCtx(who), { blockId, locale }))!.reviews.find((r) => r.state === 'requested')!;
  await requestBlockReview(staffCtx(author), { blockId, locale, reviewerId: tech.userId });
  await decideBlockReview(staffCtx(tech), { reviewId: (await pending(tech)).reviewId, decision: 'approve', nextReviewerId: care.userId });
  await decideBlockReview(staffCtx(care), { reviewId: (await pending(care)).reviewId, decision: 'approve', customerDataChecked: true });
}
