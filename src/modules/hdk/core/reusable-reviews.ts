import 'server-only';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { Locale } from '@/i18n/locales';
import { writeAudit } from '@/modules/hdc/api';
import type { BlockReviewState } from '../pref';
import { kbReusableBlockReviews, kbReusableBlockVersions } from '../schema';
import { notifyBlockReviewTx } from './flow-notify';
import type { BlockRow } from './reusable';

// Модуль hdk, слой core: согласование повторно используемого блока публичной статьи по шагам правила пространства
// (W15, строка A2.1; долг решения 0216, пункт 1; решение 0225). Работает внутри withActor. Текст блока, который стоит в
// публичной статье, проходит шаги правил пространств этих статей, как статья (для Справки два шага, последний Customer
// Care с отметкой "нет данных клиентов"), и только потом публикуется сотрудником с уровнем 4, не автором версии.
// Состояния "на проверке" у версии блока нет: утверждение привязано к отпечатку текста, правка черновика его снимает.
// Код отвечает понятно, база проверяет то же триггерами миграции 0175. Журнал и уведомления той же транзакцией.

const OBJECT = { objectType: 'kb_reusable_block' as const };

type Draft = { versionId: string; number: number; steps: number; finalSteps: number[]; round: number; cleared: boolean };

/** Черновик языка блока с правилом: сколько шагов нужно, последний раунд, пройдены ли шаги этим текстом. */
async function draftTx(tx: Tx, blockId: string, locale: Locale, opts: { lock?: boolean } = {}): Promise<Draft | null> {
  if (opts.lock) {
    await tx
      .select({ versionId: kbReusableBlockVersions.versionId })
      .from(kbReusableBlockVersions)
      .where(and(eq(kbReusableBlockVersions.blockId, blockId), eq(kbReusableBlockVersions.locale, locale), eq(kbReusableBlockVersions.state, 'draft')))
      .for('update');
  }
  const rows = await tx.execute<{ version_id: string; number: number; steps: number; final_steps: number[] | null; round: number; cleared: boolean }>(sql`
    select v.version_id, v.number, app.kb_block_review_steps(v.block_id) as steps, app.kb_block_review_round(v.version_id) as round,
           array(select g from generate_series(1, app.kb_block_review_steps(v.block_id)) g where app.kb_block_final_step(v.block_id, g)) as final_steps,
           app.kb_block_version_cleared(v.block_id, v.version_id, app.kb_doc_hash(v.doc), v.author_ids) as cleared
      from hdk_reusable_block_versions v
     where v.block_id = ${blockId}::uuid and v.locale = ${locale} and v.state = 'draft'`);
  const row = rows.rows[0];
  if (!row) return null;
  const steps = Number(row.steps);
  return { versionId: row.version_id, number: Number(row.number), steps, finalSteps: (row.final_steps ?? []).map(Number), round: Number(row.round), cleared: steps === 0 || row.cleared === true };
}

/** Сколько шагов проверки нужно тексту блока: 0, если блок не стоит в публичной статье. */
export async function blockReviewStepsTx(tx: Tx, blockId: string): Promise<number> {
  const rows = await tx.execute<{ steps: number }>(sql`select app.kb_block_review_steps(${blockId}::uuid) as steps`);
  return Number(rows.rows[0]?.steps ?? 0);
}

/** Прошёл ли черновик языка шаги правила (или они не нужны). Черновика нет: истина, публиковать нечего. */
export async function blockClearedTx(tx: Tx, blockId: string, locale: Locale): Promise<boolean> {
  return (await draftTx(tx, blockId, locale))?.cleared ?? true;
}

/** Кого из кандидатов можно назначить на шаг раунда черновика (app.kb_block_reviewer_allowed). */
export async function allowedBlockReviewersTx(
  tx: Tx,
  input: { versionId: string; round: number; step: number; requestedBy: string; candidates: readonly string[] },
): Promise<Set<string>> {
  const ids = [...new Set(input.candidates)].filter((id) => /^[0-9a-f-]{36}$/i.test(id));
  if (ids.length === 0) return new Set();
  const rows = await tx.execute<{ id: string }>(sql`
    select u::text as id from unnest(${`{${ids.join(',')}}`}::uuid[]) as u
     where app.kb_block_reviewer_allowed(${input.versionId}::uuid, ${input.round}, ${input.step}, ${input.requestedBy}::uuid, u)`);
  return new Set(rows.rows.map((r) => r.id));
}

/** Кандидаты на шаг черновика языка: шаг 1 новым раундом, следующие в текущем. */
export async function blockReviewerCandidatesTx(tx: Tx, blockId: string, locale: Locale, input: { step: number; requestedBy: string; candidates: readonly string[] }): Promise<Set<string>> {
  const draft = await draftTx(tx, blockId, locale);
  if (!draft || draft.steps === 0) return new Set();
  return allowedBlockReviewersTx(tx, { versionId: draft.versionId, round: input.step === 1 ? draft.round + 1 : draft.round, step: input.step, requestedBy: input.requestedBy, candidates: input.candidates });
}

/** Авторы текста версии и отправившие её на проверку: им возврат и утверждение. */
async function authorsTx(tx: Tx, versionId: string): Promise<string[]> {
  const rows = await tx.execute<{ ids: string[] | null }>(sql`
    select array(select distinct x from (
      select unnest(v.author_ids) as x from hdk_reusable_block_versions v where v.version_id = ${versionId}::uuid
      union all select r.requested_by from hdk_reusable_block_reviews r where r.version_id = ${versionId}::uuid and r.step = 1) s where x is not null)::text[] as ids`);
  return rows.rows[0]?.ids ?? [];
}

export type RequestOutcome = { status: 'requested'; round: number } | { status: 'no_draft' } | { status: 'not_required' } | { status: 'reviewer_not_allowed' };

/**
 * Автор отправляет черновик языка блока на проверку: строка шага 1 нового раунда. Ждущий запрос прежнего раунда
 * отменяется (текст правили или рецензент не ответил).
 */
export async function requestBlockReviewTx(tx: Tx, block: Pick<BlockRow, 'blockId'>, input: { locale: Locale; reviewerId: string; userId: string }): Promise<RequestOutcome> {
  const draft = await draftTx(tx, block.blockId, input.locale, { lock: true });
  if (!draft) return { status: 'no_draft' };
  if (draft.steps === 0) return { status: 'not_required' };
  const round = draft.round + 1;
  // Рецензент проверяется до отмены прежнего запроса: отказ не должен оставить блок без ждущего запроса (проверка
  // W15, I3; решение 0228). Правило от ждущей строки не зависит: раунд новый.
  const allowed = await allowedBlockReviewersTx(tx, { versionId: draft.versionId, round, step: 1, requestedBy: input.userId, candidates: [input.reviewerId] });
  if (!allowed.has(input.reviewerId)) return { status: 'reviewer_not_allowed' };
  const cancelled = await tx
    .update(kbReusableBlockReviews)
    .set({ state: 'cancelled' })
    .where(and(eq(kbReusableBlockReviews.versionId, draft.versionId), eq(kbReusableBlockReviews.state, 'requested')))
    .returning({ round: kbReusableBlockReviews.round, step: kbReusableBlockReviews.step, reviewerId: kbReusableBlockReviews.reviewerId });
  for (const row of cancelled)
    await writeAudit(tx, { action: 'kb.reusable_review_cancelled', ...OBJECT, objectId: block.blockId, diff: { locale: input.locale, version: draft.number, round: row.round, step: row.step, reviewerId: row.reviewerId } });
  // Блок и отпечаток текста ставит база (триггер t_hdk_reusable_block_reviews_guard): значения здесь только по форме.
  await tx.insert(kbReusableBlockReviews).values({ blockId: block.blockId, versionId: draft.versionId, reviewerId: input.reviewerId, round, step: 1, docHash: '0'.repeat(64) });
  await writeAudit(tx, { action: 'kb.reusable_review_requested', ...OBJECT, objectId: block.blockId, diff: { locale: input.locale, version: draft.number, round, step: 1, reviewerId: input.reviewerId } });
  await notifyBlockReviewTx(tx, { kind: 'kb_block_review_requested', to: [input.reviewerId], actorId: input.userId, blockId: block.blockId, locale: input.locale });
  return { status: 'requested', round };
}

export type BlockDecideOutcome =
  | { status: 'decided'; final: boolean }
  | { status: 'not_found' }
  | { status: 'not_reviewer' }
  // Строка уже решена, черновик опубликован или его текст изменился после запроса.
  | { status: 'not_pending' }
  | { status: 'invalid'; reason: 'next_reviewer' | 'customer_data' | 'note' };

/**
 * Решение назначенного рецензента по шагу. Утвердить: текст тот же, что в запросе; не последний шаг назначает
 * следующего рецензента, на последнем шаге правила отметка "нет данных клиентов". Вернуть: с причиной, раунд закрыт.
 */
export async function decideBlockReviewTx(
  tx: Tx,
  input: { reviewId: string; decision: 'approve' | 'return'; nextReviewerId?: string; customerDataChecked?: boolean; note?: string; userId: string },
): Promise<BlockDecideOutcome> {
  const [review] = await tx
    .select({
      reviewId: kbReusableBlockReviews.reviewId,
      blockId: kbReusableBlockReviews.blockId,
      versionId: kbReusableBlockReviews.versionId,
      reviewerId: kbReusableBlockReviews.reviewerId,
      round: kbReusableBlockReviews.round,
      step: kbReusableBlockReviews.step,
      state: kbReusableBlockReviews.state,
    })
    .from(kbReusableBlockReviews)
    .where(eq(kbReusableBlockReviews.reviewId, input.reviewId))
    .limit(1);
  if (!review) return { status: 'not_found' };
  if (review.reviewerId !== input.userId) return { status: 'not_reviewer' };
  if (review.state !== 'requested') return { status: 'not_pending' };
  const facts = await tx.execute<{ locale: Locale; number: number; state: string; same: boolean; steps: number; final_step: boolean }>(sql`
    select v.locale, v.number, v.state, app.kb_doc_hash(v.doc) = r.doc_hash as same, app.kb_block_review_steps(v.block_id) as steps,
           app.kb_block_final_step(v.block_id, r.step) as final_step
      from hdk_reusable_block_reviews r join hdk_reusable_block_versions v on v.version_id = r.version_id
     where r.review_id = ${review.reviewId}::uuid`);
  const version = facts.rows[0];
  if (!version || version.state !== 'draft') return { status: 'not_pending' };
  const diff = { locale: version.locale, version: Number(version.number), round: review.round, step: review.step };
  if (input.decision === 'return') {
    if (!input.note) return { status: 'invalid', reason: 'note' };
    await tx.update(kbReusableBlockReviews).set({ state: 'changes_requested', note: input.note }).where(eq(kbReusableBlockReviews.reviewId, review.reviewId));
    await writeAudit(tx, { action: 'kb.reusable_review_returned', ...OBJECT, objectId: review.blockId, diff });
    await notifyBlockReviewTx(tx, { kind: 'kb_block_review_returned', to: await authorsTx(tx, review.versionId), actorId: input.userId, blockId: review.blockId, locale: version.locale });
    return { status: 'decided', final: false };
  }
  // Утверждается текст запроса: черновик правили после отправки, нужен новый раунд.
  if (!version.same) return { status: 'not_pending' };
  const last = review.step >= Number(version.steps);
  if (version.final_step && !input.customerDataChecked) return { status: 'invalid', reason: 'customer_data' };
  if (!last) {
    if (!input.nextReviewerId) return { status: 'invalid', reason: 'next_reviewer' };
    const allowed = await allowedBlockReviewersTx(tx, { versionId: review.versionId, round: review.round, step: review.step + 1, requestedBy: input.userId, candidates: [input.nextReviewerId] });
    if (!allowed.has(input.nextReviewerId)) return { status: 'invalid', reason: 'next_reviewer' };
  }
  await tx
    .update(kbReusableBlockReviews)
    .set({ state: 'approved', customerDataChecked: input.customerDataChecked === true })
    .where(eq(kbReusableBlockReviews.reviewId, review.reviewId));
  if (!last) {
    await tx.insert(kbReusableBlockReviews).values({ blockId: review.blockId, versionId: review.versionId, reviewerId: input.nextReviewerId!, round: review.round, step: review.step + 1, docHash: '0'.repeat(64) });
  }
  await writeAudit(tx, {
    action: 'kb.reusable_review_approved',
    ...OBJECT,
    objectId: review.blockId,
    diff: { ...diff, final: last, ...(last ? {} : { nextReviewerId: input.nextReviewerId! }), customerDataChecked: input.customerDataChecked === true },
  });
  if (last) await notifyBlockReviewTx(tx, { kind: 'kb_block_review_approved', to: await authorsTx(tx, review.versionId), actorId: input.userId, blockId: review.blockId, locale: version.locale });
  else await notifyBlockReviewTx(tx, { kind: 'kb_block_review_requested', to: [input.nextReviewerId!], actorId: input.userId, blockId: review.blockId, locale: version.locale });
  return { status: 'decided', final: last };
}

export type BlockReviewView = {
  /** Блок стоит в публичной статье: его текст проходит шаги правила. */
  required: boolean;
  steps: number;
  /** Шаги, последние в правиле хотя бы одного пространства: на них отметка "нет данных клиентов". */
  finalSteps: number[];
  /** Черновик языка, к которому относятся строки; черновика нет: null. */
  versionId: string | null;
  round: number;
  /** Все шаги правила пройдены текущим текстом черновика (или не нужны). */
  cleared: boolean;
  reviews: {
    reviewId: string;
    round: number;
    step: number;
    reviewerId: string;
    requestedBy: string | null;
    state: BlockReviewState;
    note: string | null;
    decidedOn: Date | null;
    /** Утверждение относится к текущему тексту черновика. */
    current: boolean;
  }[];
};

/** Проверка черновика языка блока для страницы блока: правило, строки шагов всех раундов. */
export async function blockReviewViewTx(tx: Tx, blockId: string, locale: Locale): Promise<BlockReviewView> {
  const draft = await draftTx(tx, blockId, locale);
  if (!draft) {
    const steps = await blockReviewStepsTx(tx, blockId);
    return { required: steps > 0, steps, finalSteps: [], versionId: null, round: 0, cleared: steps === 0, reviews: [] };
  }
  const reviews = await tx
    .select({
      reviewId: kbReusableBlockReviews.reviewId,
      round: kbReusableBlockReviews.round,
      step: kbReusableBlockReviews.step,
      reviewerId: kbReusableBlockReviews.reviewerId,
      requestedBy: kbReusableBlockReviews.requestedBy,
      state: kbReusableBlockReviews.state,
      note: kbReusableBlockReviews.note,
      decidedOn: kbReusableBlockReviews.decidedOn,
      current: sql<boolean>`hdk_reusable_block_reviews.doc_hash = (select app.kb_doc_hash(v.doc) from hdk_reusable_block_versions v where v.version_id = hdk_reusable_block_reviews.version_id)`,
    })
    .from(kbReusableBlockReviews)
    .where(eq(kbReusableBlockReviews.versionId, draft.versionId))
    .orderBy(asc(kbReusableBlockReviews.round), asc(kbReusableBlockReviews.step));
  return { required: draft.steps > 0, steps: draft.steps, finalSteps: draft.finalSteps, versionId: draft.versionId, round: draft.round, cleared: draft.cleared, reviews };
}

/** Блок строки рецензии: уровень решающего проверяется по блоку. */
export async function blockOfReviewTx(tx: Tx, reviewId: string): Promise<string | null> {
  const [row] = await tx.select({ blockId: kbReusableBlockReviews.blockId }).from(kbReusableBlockReviews).where(eq(kbReusableBlockReviews.reviewId, reviewId)).limit(1);
  return row?.blockId ?? null;
}
