import 'server-only';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import { writeAudit } from '@/modules/hdc/api';
import { collectBlockIds, safeParseSolutionDoc } from '../doc-schema';
import type { HdkErrorReason } from '../error';
import type { ReviewKind, ReviewState, VersionState } from '../pref';
import { type ApprovalPolicy, kbArticles, kbArticleVersions, kbReviewComments, kbReviews } from '../schema';
import { type ArticleRow, lockArticleTx, versionByIdTx } from './editor';
import { transitionTx } from './flow';
import { notifyFlowTx } from './flow-notify';
import { type Review, reviewTx } from './publish';
import { KB_LEVELS } from '../pref';

// Модуль hdk, слой core: рецензии и замечания к абзацу (веха K2, задача 2; ТЗ 18.7, 18.8 строки 4376-4377; KB-20,
// KB-43, UX-W-14; решения 4-8 плана K2). Работает внутри withActor. Код отвечает понятно (кого можно выбрать, почему
// нельзя утвердить), база проверяет то же триггерами hdk_reviews, hdk_review_comments и версии (миграция 0161).
// Каждое изменение состояния пишет журнал аудита и ставит уведомление той же транзакцией.

const AUTHOR_TEXT = { objectType: 'solution' as const };

export async function policyTx(tx: Tx, articleId: string): Promise<ApprovalPolicy> {
  const rows = await tx.execute<{ policy: ApprovalPolicy }>(sql`select app.kb_article_policy(${articleId}::uuid) as policy`);
  return rows.rows[0]?.policy ?? { steps: 1, self_publish: true };
}

async function roundTx(tx: Tx, versionId: string): Promise<number> {
  const rows = await tx.execute<{ round: number }>(sql`select app.kb_version_round(${versionId}::uuid) as round`);
  return Number(rows.rows[0]?.round ?? 0);
}

async function authorsTx(tx: Tx, versionId: string): Promise<string[]> {
  const rows = await tx.execute<{ authors: string[] }>(sql`select app.kb_version_authors(${versionId}::uuid)::text[] as authors`);
  return rows.rows[0]?.authors ?? [];
}

/**
 * Кого можно назначить на шаг (решение 7 плана K2): уровень не ниже 3 в пространстве статьи; при self_publish false не
 * автор версии (создавший, правивший текст последним, отправивший), не назначающий и не проверявший другой шаг этого
 * раунда; на последнем шаге при final_roles только эти роли. То же проверяет триггер hdk_reviews.
 */
export async function allowedReviewersTx(
  tx: Tx,
  article: Pick<ArticleRow, 'articleId' | 'spaceId'>,
  input: { versionId: string; step: number; requestedBy: string; candidates: readonly string[] },
): Promise<Set<string>> {
  const ids = [...new Set(input.candidates)].filter((id) => /^[0-9a-f-]{36}$/i.test(id));
  if (ids.length === 0) return new Set();
  const policy = await policyTx(tx, article.articleId);
  const round = input.step === 1 ? (await roundTx(tx, input.versionId)) + 1 : await roundTx(tx, input.versionId);
  const finalRoles = input.step === policy.steps && policy.final_roles ? policy.final_roles : null;
  const rows = await tx.execute<{ id: string }>(sql`
    select u::text as id from unnest(${`{${ids.join(',')}}`}::uuid[]) as u
     where app.kb_user_level(${article.spaceId}::uuid, u) >= ${KB_LEVELS.reviewer}
       and (${policy.self_publish} or not (
             u = any (app.kb_version_authors(${input.versionId}::uuid)) or u = ${input.requestedBy}::uuid
             or (${input.step} = 1 and u::text = (select v.modified_by from hdk_article_versions v where v.version_id = ${input.versionId}::uuid))
             or exists (select 1 from hdk_reviews r where r.version_id = ${input.versionId}::uuid and r.kind = 'step' and r.round = ${round} and r.reviewer_id = u)))
       and (${finalRoles === null} or coalesce(app.kb_user_role(u), '') = any (${`{${(finalRoles ?? []).join(',')}}`}::text[]))`);
  return new Set(rows.rows.map((r) => r.id));
}

export type SubmitOutcome = { status: 'in_review'; round: number } | ({ status: 'not_ready' } & Review) | { status: 'conflict' } | { status: 'not_found' } | { status: 'reviewer_not_allowed' };

/**
 * Отправка на проверку (ТЗ 18.7: обязательные пункты панели готовности выполнены, выбран рецензент). Черновик того же
 * текста, что видел автор; строка рецензии шага 1 нового раунда, затем переход версии. Текст на проверке не меняется.
 */
export async function submitTx(
  tx: Tx,
  article: ArticleRow,
  input: { locale: Locale; versionId: string; revision: string; reviewerId: string; userId: string; allowedDomains: readonly string[]; /** Без уведомления: одно на всю версию API ставит вызывающий код (план HDK3, В2). */ silent?: boolean },
): Promise<SubmitOutcome> {
  await lockArticleTx(tx, article.articleId);
  const version = await versionByIdTx(tx, article.articleId, input.locale, input.versionId, { lock: true });
  if (!version) return { status: 'not_found' };
  if (version.state !== 'draft' || version.revision !== input.revision) return { status: 'conflict' };
  // Перевод на проверку не уходит: его публикует публикующий из черновика (KB-63; план HDK2, Б14).
  if (input.locale !== article.originalLocale) return { status: 'conflict' };
  const parsed = safeParseSolutionDoc(version.doc);
  if (!parsed.success) return { status: 'not_found' };
  const review = await reviewTx(
    tx,
    article,
    // "Коротко" версии: пункт готовности обязателен (решение 0209), без поля он видел бы пустое.
    { title: version.title, doc: parsed.data, isMachine: version.isMachine, sourceVersionId: version.sourceVersionId, untrustedConfirmed: version.untrustedConfirmed, summary: version.summary },
    input.allowedDomains,
    null,
  );
  if (!review.readiness.ready || review.filesNotClean.length > 0) return { status: 'not_ready', ...review };
  const allowed = await allowedReviewersTx(tx, article, { versionId: version.versionId, step: 1, requestedBy: input.userId, candidates: [input.reviewerId] });
  if (!allowed.has(input.reviewerId)) return { status: 'reviewer_not_allowed' };
  const round = (await roundTx(tx, version.versionId)) + 1;
  await tx.insert(kbReviews).values({ articleId: article.articleId, versionId: version.versionId, locale: input.locale, reviewerId: input.reviewerId, round, step: 1, kind: 'step' });
  if (!(await transitionTx(tx, { versionId: version.versionId, from: 'draft', to: 'in_review' }))) return { status: 'conflict' };
  await writeAudit(tx, {
    action: 'kb.review_requested',
    ...AUTHOR_TEXT,
    objectId: article.articleId,
    diff: { number: article.number, locale: input.locale, version: version.number, round, step: 1, reviewerId: input.reviewerId },
  });
  if (!input.silent) await notifyFlowTx(tx, { kind: 'kb_review_requested', to: [input.reviewerId], actorId: input.userId, article, title: version.title, locale: input.locale });
  return { status: 'in_review', round };
}

type ReviewRow = {
  reviewId: string;
  articleId: string;
  versionId: string;
  locale: Locale;
  round: number;
  step: number;
  kind: ReviewKind;
  reviewerId: string;
  requestedBy: string | null;
  state: ReviewState;
};

const reviewColumns = {
  reviewId: kbReviews.reviewId,
  articleId: kbReviews.articleId,
  versionId: kbReviews.versionId,
  locale: kbReviews.locale,
  round: kbReviews.round,
  step: kbReviews.step,
  kind: kbReviews.kind,
  reviewerId: kbReviews.reviewerId,
  requestedBy: kbReviews.requestedBy,
  state: kbReviews.state,
};

export async function reviewByIdTx(tx: Tx, reviewId: string): Promise<ReviewRow | null> {
  const [row] = await tx.select(reviewColumns).from(kbReviews).where(eq(kbReviews.reviewId, reviewId)).limit(1).for('update');
  return row ?? null;
}

/** Номер, пространство и его самая широкая аудитория статьи рецензии: для журнала, уведомлений и правила. */
async function articleOfTx(tx: Tx, articleId: string): Promise<{ articleId: string; number: number; spaceId: string; spaceMaxAudience: string } | null> {
  const [row] = await tx
    .select({ articleId: kbArticles.articleId, number: kbArticles.number, spaceId: kbArticles.spaceId, spaceMaxAudience: kbArticles.spaceMaxAudience })
    .from(kbArticles)
    .where(eq(kbArticles.articleId, articleId))
    .limit(1);
  return row ?? null;
}

export type DecideOutcome =
  | { status: 'decided'; state: VersionState }
  | { status: 'not_found' }
  | { status: 'not_reviewer' }
  | { status: 'not_pending' }
  // Утвердить с открытым замечанием, вернуть без него, шаг без следующего рецензента, последний шаг публичного
  // пространства без отметки "нет данных клиентов", следующий рецензент не по правилу.
  | { status: 'invalid'; reason: HdkErrorReason };

/**
 * Решение рецензента (ТЗ 18.7, строки 4325-4326). Утвердить шаг: строка рецензии approved; не последний шаг назначает
 * следующего рецензента, последний переводит версию в утверждённые. Вернуть: при открытом замечании, версия снова
 * черновик, раунд закрыт.
 */
export async function decideTx(
  tx: Tx,
  input: { reviewId: string; decision: 'approve' | 'return'; nextReviewerId?: string; customerDataChecked?: boolean; userId: string; silent?: boolean },
): Promise<DecideOutcome> {
  // Сначала блокировка статьи, потом строка рецензии: тот же порядок, что у "Отклонить" и "Вернуть в черновик",
  // иначе одновременные решения по одной версии ждут друг друга (40P01; план HDK2, Б19).
  const [scope] = await tx.select({ articleId: kbReviews.articleId }).from(kbReviews).where(eq(kbReviews.reviewId, input.reviewId)).limit(1);
  if (!scope) return { status: 'not_found' };
  await lockArticleTx(tx, scope.articleId);
  const review = await reviewByIdTx(tx, input.reviewId);
  if (!review) return { status: 'not_found' };
  if (review.reviewerId !== input.userId) return { status: 'not_reviewer' };
  if (review.state !== 'requested' || review.kind !== 'step') return { status: 'not_pending' };
  const article = await articleOfTx(tx, review.articleId);
  if (!article) return { status: 'not_found' };
  const [version] = await tx
    .select({ state: kbArticleVersions.state, number: kbArticleVersions.number, title: kbArticleVersions.title })
    .from(kbArticleVersions)
    .where(eq(kbArticleVersions.versionId, review.versionId))
    .limit(1)
    .for('update');
  if (!version || version.state !== 'in_review') return { status: 'not_pending' };
  const open = await openCommentsTx(tx, review.versionId);
  const policy = await policyTx(tx, review.articleId);
  const diff = { number: article.number, locale: review.locale, version: version.number, round: review.round, step: review.step };
  if (input.decision === 'return') {
    if (open === 0) return { status: 'invalid', reason: 'no_open_comments' };
    await tx.update(kbReviews).set({ state: 'changes_requested' }).where(eq(kbReviews.reviewId, review.reviewId));
    await transitionTx(tx, { versionId: review.versionId, from: 'in_review', to: 'draft' });
    await writeAudit(tx, { action: 'kb.review_returned', ...AUTHOR_TEXT, objectId: review.articleId, diff: { ...diff, openComments: open } });
    if (!input.silent) await notifyFlowTx(tx, { kind: 'kb_review_returned', to: await authorsTx(tx, review.versionId), actorId: input.userId, article, title: version.title, locale: review.locale });
    return { status: 'decided', state: 'draft' };
  }
  if (open > 0) return { status: 'invalid', reason: 'open_comments' };
  const last = review.step >= policy.steps;
  // Последний шаг пространства, открытого до public: рецензент отмечает "нет данных клиентов" (ТЗ 18.8, строка 4426).
  if (last && article.spaceMaxAudience === 'public' && !input.customerDataChecked) return { status: 'invalid', reason: 'customer_data' };
  if (!last) {
    if (!input.nextReviewerId) return { status: 'invalid', reason: 'next_reviewer' };
    const allowed = await allowedReviewersTx(tx, article, {
      versionId: review.versionId,
      step: review.step + 1,
      requestedBy: input.userId,
      candidates: [input.nextReviewerId],
    });
    if (!allowed.has(input.nextReviewerId)) return { status: 'invalid', reason: 'next_reviewer' };
  }
  await tx.update(kbReviews).set({ state: 'approved', customerDataChecked: input.customerDataChecked === true }).where(eq(kbReviews.reviewId, review.reviewId));
  if (!last) {
    await tx.insert(kbReviews).values({
      articleId: review.articleId,
      versionId: review.versionId,
      locale: review.locale,
      reviewerId: input.nextReviewerId!,
      round: review.round,
      step: review.step + 1,
      kind: 'step',
    });
  } else {
    await transitionTx(tx, { versionId: review.versionId, from: 'in_review', to: 'approved' });
  }
  await writeAudit(tx, {
    action: 'kb.review_approved',
    ...AUTHOR_TEXT,
    objectId: review.articleId,
    diff: { ...diff, final: last, ...(last ? {} : { nextReviewerId: input.nextReviewerId! }), customerDataChecked: input.customerDataChecked === true },
  });
  // Последний шаг: авторам "утверждена"; не последний: следующему рецензенту запрос.
  if (input.silent) return { status: 'decided', state: last ? 'approved' : 'in_review' };
  if (last) await notifyFlowTx(tx, { kind: 'kb_review_approved', to: await authorsTx(tx, review.versionId), actorId: input.userId, article, title: version.title, locale: review.locale });
  else await notifyFlowTx(tx, { kind: 'kb_review_requested', to: [input.nextReviewerId!], actorId: input.userId, article, title: version.title, locale: review.locale });
  return { status: 'decided', state: last ? 'approved' : 'in_review' };
}

async function openCommentsTx(tx: Tx, versionId: string): Promise<number> {
  const rows = await tx.execute<{ n: number }>(sql`select app.kb_open_comments(${versionId}::uuid) as n`);
  return Number(rows.rows[0]?.n ?? 0);
}

export type CommentOutcome = { status: 'added'; commentId: string } | { status: 'not_found' } | { status: 'not_in_review' } | { status: 'no_block' };

/** Замечание рецензента к блоку версии на проверке (UX-W-14): блок есть в документе версии сейчас. */
export async function addCommentTx(tx: Tx, article: ArticleRow, input: { versionId: string; blockId: string; body: string }): Promise<CommentOutcome> {
  const [version] = await tx
    .select({ locale: kbArticleVersions.locale, state: kbArticleVersions.state, doc: kbArticleVersions.doc })
    .from(kbArticleVersions)
    .where(and(eq(kbArticleVersions.versionId, input.versionId), eq(kbArticleVersions.articleId, article.articleId)))
    .limit(1);
  if (!version) return { status: 'not_found' };
  if (version.state !== 'in_review') return { status: 'not_in_review' };
  if (!collectBlockIds(version.doc).includes(input.blockId)) return { status: 'no_block' };
  const [row] = await tx
    .insert(kbReviewComments)
    .values({ articleId: article.articleId, versionId: input.versionId, locale: version.locale, blockId: input.blockId, body: input.body })
    .returning({ commentId: kbReviewComments.commentId });
  return { status: 'added', commentId: row!.commentId };
}

/** Ответ на замечание: автор или рецензент, к замечанию любой версии этой статьи. */
export async function replyTx(tx: Tx, article: ArticleRow, input: { commentId: string; body: string }): Promise<{ commentId: string } | null> {
  const [parent] = await tx
    .select({ versionId: kbReviewComments.versionId, locale: kbReviewComments.locale })
    .from(kbReviewComments)
    .where(and(eq(kbReviewComments.commentId, input.commentId), eq(kbReviewComments.articleId, article.articleId), isNull(kbReviewComments.parentId)))
    .limit(1);
  if (!parent) return null;
  const [row] = await tx
    .insert(kbReviewComments)
    .values({ articleId: article.articleId, versionId: parent.versionId, locale: parent.locale, parentId: input.commentId, body: input.body })
    .returning({ commentId: kbReviewComments.commentId });
  return row ?? null;
}

/** Закрыть замечание: его автор или автор версии (проверяет и база). Ложь: замечания нет или оно уже закрыто. */
export async function resolveTx(tx: Tx, article: ArticleRow, input: { commentId: string; userId: string }): Promise<'resolved' | 'not_found' | 'not_allowed'> {
  const [comment] = await tx
    .select({ versionId: kbReviewComments.versionId, authorId: kbReviewComments.authorId, resolvedOn: kbReviewComments.resolvedOn })
    .from(kbReviewComments)
    .where(and(eq(kbReviewComments.commentId, input.commentId), eq(kbReviewComments.articleId, article.articleId), isNull(kbReviewComments.parentId)))
    .limit(1);
  if (!comment || comment.resolvedOn) return 'not_found';
  if (comment.authorId !== input.userId && !(await authorsTx(tx, comment.versionId)).includes(input.userId)) return 'not_allowed';
  await tx.update(kbReviewComments).set({ resolvedOn: sql`now()`, resolvedBy: input.userId }).where(eq(kbReviewComments.commentId, input.commentId));
  return 'resolved';
}

/**
 * Автор возвращает утверждённую версию в черновик (ТЗ 18.7: "Утверждение сбрасывается"): утверждённые строки
 * последнего раунда reset, версия черновик. Может автор версии или публикующий (уровень 4, проверяет слой api).
 */
export async function withdrawTx(tx: Tx, article: ArticleRow, input: { locale: Locale; versionId: string; userId: string; level: number }): Promise<'withdrawn' | 'not_found' | 'not_allowed' | 'conflict'> {
  await lockArticleTx(tx, article.articleId);
  const version = await versionByIdTx(tx, article.articleId, input.locale, input.versionId, { lock: true });
  if (!version) return 'not_found';
  if (version.state !== 'approved') return 'conflict';
  if (input.level < KB_LEVELS.publisher && !(await authorsTx(tx, version.versionId)).includes(input.userId)) return 'not_allowed';
  const round = await roundTx(tx, version.versionId);
  // Сначала версия уходит из утверждённых, потом сбрасываются строки: база сбрасывает утверждение только у версии,
  // которая уже не утверждена (находка B9, решение 0216).
  if (!(await transitionTx(tx, { versionId: version.versionId, from: 'approved', to: 'draft' }))) return 'conflict';
  const reset = await tx
    .update(kbReviews)
    .set({ state: 'reset' })
    .where(and(eq(kbReviews.versionId, version.versionId), eq(kbReviews.round, round), eq(kbReviews.kind, 'step'), eq(kbReviews.state, 'approved')))
    .returning({ reviewId: kbReviews.reviewId });
  await writeAudit(tx, { action: 'kb.review_reset', ...AUTHOR_TEXT, objectId: article.articleId, diff: { number: article.number, locale: input.locale, version: version.number, round, reset: reset.length } });
  return 'withdrawn';
}

/**
 * Отклонить версию (ТЗ 18.7, "Любое -> Отклонена"): черновик автор (уровень 2), версию на проверке, утверждённую и
 * запланированную управляющий (уровень 5). Ждущие запросы отменяются; версия остаётся в истории, язык свободен.
 */
export async function rejectTx(tx: Tx, article: ArticleRow, input: { locale: Locale; versionId: string; level: number }): Promise<'rejected' | 'not_found' | 'not_allowed' | 'conflict'> {
  await lockArticleTx(tx, article.articleId);
  // Без блокировки строки: FOR UPDATE спрашивает политики изменения, и автор не увидел бы версию на проверке, которую
  // отклонить не может; ответ "нет прав" вместо "не найдено". Статья заблокирована выше, переход сверяет состояние.
  const version = await versionByIdTx(tx, article.articleId, input.locale, input.versionId);
  if (!version) return 'not_found';
  if (!(['draft', 'in_review', 'approved', 'scheduled'] as const).some((s) => s === version.state)) return 'conflict';
  if (input.level < (version.state === 'draft' ? KB_LEVELS.author : KB_LEVELS.manager)) return 'not_allowed';
  // Сначала версия отклоняется, потом отменяются ждущие запросы: база отменяет запрос только у версии, которая уже не
  // на проверке (находка B9, решение 0216).
  if (!(await transitionTx(tx, { versionId: version.versionId, from: version.state, to: 'rejected' }))) return 'conflict';
  const cancelled = await tx
    .update(kbReviews)
    .set({ state: 'cancelled' })
    .where(and(eq(kbReviews.versionId, version.versionId), eq(kbReviews.state, 'requested')))
    .returning({ reviewId: kbReviews.reviewId });
  await writeAudit(tx, {
    action: 'kb.version_rejected',
    ...AUTHOR_TEXT,
    objectId: article.articleId,
    diff: { number: article.number, locale: input.locale, version: version.number, from: version.state, cancelled: cancelled.length },
  });
  return 'rejected';
}

export type ReviewView = {
  versionId: string;
  versionNumber: number;
  state: VersionState;
  round: number;
  policy: { steps: number; selfPublish: boolean; finalRoles: string[] };
  reviews: { reviewId: string; round: number; step: number; kind: ReviewKind; reviewerId: string; requestedBy: string | null; state: ReviewState; decidedOn: Date | null }[];
  comments: {
    commentId: string;
    blockId: string;
    body: string;
    authorId: string | null;
    open: boolean;
    /** Блока больше нет в тексте версии: показывается "абзац удалён", замечание остаётся открытым, пока его не закроют. */
    detached: boolean;
    createdOn: Date;
    replies: { commentId: string; body: string; authorId: string | null; createdOn: Date }[];
  }[];
};

/** Рецензия рабочей версии языка (или последней, если рабочей нет) для страницы рецензии и редактора. */
export async function reviewViewTx(tx: Tx, article: ArticleRow, locale: Locale): Promise<ReviewView | null> {
  const [version] = await tx
    .select({ versionId: kbArticleVersions.versionId, number: kbArticleVersions.number, state: kbArticleVersions.state, doc: kbArticleVersions.doc })
    .from(kbArticleVersions)
    .where(and(eq(kbArticleVersions.articleId, article.articleId), eq(kbArticleVersions.locale, locale)))
    .orderBy(sql`case when ${kbArticleVersions.state} in ('draft', 'in_review', 'approved') then 0 else 1 end`, desc(kbArticleVersions.number))
    .limit(1);
  if (!version) return null;
  const policy = await policyTx(tx, article.articleId);
  const reviews = await tx
    .select({
      reviewId: kbReviews.reviewId,
      round: kbReviews.round,
      step: kbReviews.step,
      kind: kbReviews.kind,
      reviewerId: kbReviews.reviewerId,
      requestedBy: kbReviews.requestedBy,
      state: kbReviews.state,
      decidedOn: kbReviews.decidedOn,
    })
    .from(kbReviews)
    .where(eq(kbReviews.versionId, version.versionId))
    .orderBy(asc(kbReviews.round), asc(kbReviews.step), asc(kbReviews.createdOn));
  const rows = await tx
    .select({
      commentId: kbReviewComments.commentId,
      parentId: kbReviewComments.parentId,
      blockId: kbReviewComments.blockId,
      body: kbReviewComments.body,
      authorId: kbReviewComments.authorId,
      resolvedOn: kbReviewComments.resolvedOn,
      createdOn: kbReviewComments.createdOn,
    })
    .from(kbReviewComments)
    .where(eq(kbReviewComments.versionId, version.versionId))
    .orderBy(asc(kbReviewComments.createdOn), asc(kbReviewComments.commentId));
  const blocks = new Set(collectBlockIds(version.doc));
  const roots = rows.filter((r) => r.parentId === null);
  return {
    versionId: version.versionId,
    versionNumber: version.number,
    state: version.state,
    round: reviews.filter((r) => r.kind === 'step').reduce((max, r) => Math.max(max, r.round), 0),
    policy: { steps: policy.steps, selfPublish: policy.self_publish, finalRoles: policy.final_roles ?? [] },
    reviews,
    comments: roots.map((root) => ({
      commentId: root.commentId,
      blockId: root.blockId ?? '',
      body: root.body,
      authorId: root.authorId,
      open: root.resolvedOn === null,
      detached: !blocks.has(root.blockId ?? ''),
      createdOn: root.createdOn,
      replies: rows.filter((r) => r.parentId === root.commentId).map((r) => ({ commentId: r.commentId, body: r.body, authorId: r.authorId, createdOn: r.createdOn })),
    })),
  };
}

/** Рабочая версия языка (черновик, на проверке, утверждена): для выбора рецензента. */
export async function workingVersionIdTx(tx: Tx, articleId: string, locale: Locale): Promise<string | null> {
  const [row] = await tx
    .select({ versionId: kbArticleVersions.versionId })
    .from(kbArticleVersions)
    .where(and(eq(kbArticleVersions.articleId, articleId), eq(kbArticleVersions.locale, locale), inArray(kbArticleVersions.state, ['draft', 'in_review', 'approved'])))
    .limit(1);
  return row?.versionId ?? null;
}

/** Статья и пространство строки рецензии: уровень решающего проверяется в пространстве статьи. */
export async function reviewScopeTx(tx: Tx, reviewId: string): Promise<{ articleId: string; spaceId: string } | null> {
  const [row] = await tx
    .select({ articleId: kbArticles.articleId, spaceId: kbArticles.spaceId })
    .from(kbReviews)
    .innerJoin(kbArticles, eq(kbArticles.articleId, kbReviews.articleId))
    .where(eq(kbReviews.reviewId, reviewId))
    .limit(1);
  return row ?? null;
}
