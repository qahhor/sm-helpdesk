import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { cleanUserText } from '@/modules/hdc/pref';
import { namesOf, type StaffContext } from '@/modules/hdu/api';
import { qaCoverageTx, qaReviewsTx, qaSampleTx, qaTargetTx, saveQaReviewTx } from '../core/qa';
import { HdtError } from '../error';
import { parseInput } from '../input';
import type { Period } from '../metrics-util';
import { QA_COMMENT_MAX, QA_CRITERIA, QA_REVIEWS_MAX, type QaCriterion, REPORT_REVIEW_ROLES } from '../pref';
import { type QaAgentSummary, qaSummary } from '../qa';
import { metricsPeriod } from './metrics';
import { requireStaff } from '../guard';

// Модуль hdt, слой api: проверка ответов сотрудника по чек-листу (план SQ1, шаг SQ1-5; решение 0425). Проверяют
// Customer Care и администратор, свои ответы не проверяют. Сотрудник видит свои проверки и свою сводку. Это оценка
// качества ответов, а не KPI сотрудника (KPI в треде INT1, решение 0431): без рейтинга, сводка по имени. Модели AI
// ничего не передаётся (перечень 14.3 ТЗ не меняется).

const REVIEWER_ROLES: readonly string[] = REPORT_REVIEW_ROLES;
/** Ответов сотрудника на форме проверки. */
export const QA_REPLIES_MAX = 30;
export { QA_COMMENT_MAX, QA_CRITERIA };

export function canReviewQa(ctx: StaffContext): boolean {
  return ctx?.actor?.type === 'staff' && REVIEWER_ROLES.includes(ctx.actor.staffRole);
}

export type QaReviewView = {
  reviewId: string;
  number: number;
  title: string;
  agentId: string;
  agentName: string;
  reviewerName: string;
  points: Record<QaCriterion, number>;
  critical: boolean;
  score: number;
  comment: string | null;
  reviewedOn: Date;
};

export type QaMetrics = {
  period: Period;
  coverage: { total: number; checked: number } | null;
  canReview: boolean;
  /** Выборка на проверку: только у проверяющих. */
  sample: { number: number; title: string; agentId: string; agentName: string; csatScore: number | null; replies: number; resolvedOn: Date }[];
  /** Сводка по сотрудникам, по имени (без рейтинга). Сотрудник без права проверки видит только себя. */
  agents: { agentId: string; agentName: string; summary: QaAgentSummary }[];
  reviews: QaReviewView[];
  capped: boolean;
};

/** Подраздел "Качество ответов" в "Показателях". */
export async function getQaMetrics(ctx: StaffContext, input: unknown, now: Date = new Date()): Promise<QaMetrics> {
  requireStaff(ctx);
  const period = await metricsPeriod(ctx, input, now);
  const canReview = canReviewQa(ctx);
  const onlyAgent = canReview ? null : ctx.actor.userId;
  const mode = z.object({sample: z.enum(['risk','baseline','repeat']).optional()}).safeParse(input);
  const [sample, rows, coverage] = await withActor(ctx.actor, async (tx) => [canReview ? await qaSampleTx(tx, period, null, mode.success ? mode.data.sample : undefined) : [], await qaReviewsTx(tx, period, onlyAgent, QA_REVIEWS_MAX), canReview ? await qaCoverageTx(tx, period) : null] as const);
  const names = await namesOf(ctx.actor, [...sample.map((row) => row.agentId), ...rows.flatMap((row) => [row.agentId, row.reviewerId])]);
  const reviews: QaReviewView[] = rows.map((row) => ({
    reviewId: row.reviewId,
    number: row.number,
    title: row.title,
    agentId: row.agentId,
    agentName: names.get(row.agentId) ?? '',
    reviewerName: names.get(row.reviewerId) ?? '',
    points: Object.fromEntries(QA_CRITERIA.map((key) => [key, row[key]])) as Record<QaCriterion, number>,
    critical: row.critical,
    score: row.score,
    comment: row.comment,
    reviewedOn: row.reviewedOn,
  }));
  const byAgent = new Map<string, typeof rows>();
  for (const row of rows) byAgent.set(row.agentId, [...(byAgent.get(row.agentId) ?? []), row]);
  const agents = [...byAgent.entries()]
    .map(([agentId, list]) => ({ agentId, agentName: names.get(agentId) ?? '', summary: qaSummary(list) }))
    .sort((a, b) => a.agentName.localeCompare(b.agentName) || a.agentId.localeCompare(b.agentId));
  return {
    period,
    canReview, coverage,
    sample: sample.map((row) => ({ number: row.number, title: row.title, agentId: row.agentId, agentName: names.get(row.agentId) ?? '', csatScore: row.csatScore, replies: row.replies, resolvedOn: row.resolvedOn })),
    agents,
    reviews,
    capped: rows.length >= QA_REVIEWS_MAX,
  };
}

const targetInput = z.strictObject({ number: z.coerce.number().int().positive(), agent: z.uuid() });

export type QaForm = {
  number: number;
  title: string;
  status: string;
  agentId: string;
  agentName: string;
  replies: { messageId: string; body: string; createdOn: Date }[];
  review: { points: Record<QaCriterion, number>; critical: boolean; comment: string | null; reviewerName: string; reviewedOn: Date } | null;
};

/** Форма проверки: обращение, ответы сотрудника клиенту и прежняя проверка. Только проверяющим; свои ответы нельзя. */
export async function getQaForm(ctx: StaffContext, input: unknown): Promise<QaForm> {
  if (!canReviewQa(ctx)) throw new HdtError('forbidden');
  const data = parseInput(targetInput, input);
  if (data.agent === ctx.actor.userId) throw new HdtError('forbidden');
  const target = await withActor(ctx.actor, (tx) => qaTargetTx(tx, data.number, data.agent, QA_REPLIES_MAX));
  if (!target) throw new HdtError('not_found');
  const names = await namesOf(ctx.actor, [data.agent, ...(target.review ? [target.review.reviewerId] : [])]);
  return {
    number: target.number,
    title: target.title,
    status: target.status,
    agentId: data.agent,
    agentName: names.get(data.agent) ?? '',
    replies: target.replies,
    review: target.review
      ? {
          points: Object.fromEntries(QA_CRITERIA.map((key) => [key, target.review![key]])) as Record<QaCriterion, number>,
          critical: target.review.critical,
          comment: target.review.comment,
          reviewerName: names.get(target.review.reviewerId) ?? '',
          reviewedOn: target.review.reviewedOn,
        }
      : null,
  };
}

const point = z.coerce.number().int().min(0).max(2);
const saveInput = z.strictObject({
  number: z.coerce.number().int().positive(),
  agent: z.uuid(),
  understood: point,
  correct: point,
  clarity: point,
  tone: point,
  process: point,
  critical: z.boolean(),
  comment: z.preprocess((value) => (typeof value !== 'string' || value.trim() === '' ? undefined : value), z.string().overwrite(cleanUserText).trim().max(QA_COMMENT_MAX).optional()),
});

/** Сохранить проверку. Журнал аудита qa.reviewed в той же транзакции. */
export async function saveQaReview(ctx: StaffContext, input: unknown): Promise<void> {
  if (!canReviewQa(ctx)) throw new HdtError('forbidden');
  const data = parseInput(saveInput, input);
  await saveQaReviewTx(ctx.actor, {
    number: data.number,
    agentId: data.agent,
    understood: data.understood,
    correct: data.correct,
    clarity: data.clarity,
    tone: data.tone,
    process: data.process,
    critical: data.critical,
    comment: data.comment ?? null,
  });
}
