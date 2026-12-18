import 'server-only';
import { and, desc, eq, gte, lt, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { type StaffActor, withActor } from '@/db/with-actor';
import { writeAudit } from '@/modules/hdc/api';
import { HdtError } from '../error';
import type { Period } from '../metrics-util';
import { QA_SAMPLE_MAX, QA_SAMPLE_PER_AGENT } from '../pref';
import { type QaPoints, qaScore } from '../qa';
import { qaReviews, ticketMessages, tickets } from '../schema';

// Модуль hdt, слой core: проверка ответов сотрудника по чек-листу (план SQ1, шаг SQ1-5; решение 0425). Выборка
// берёт решённые и закрытые обращения периода, где сотрудник писал клиенту, ещё без проверки: сначала с низкой
// оценкой клиента (1-3), затем в постоянном случайном порядке, не больше пяти на сотрудника. Проверку пишут Customer
// Care и администратор (политики RLS 0374), запись в журнал аудита в той же транзакции.

function eligiblePairs(period: Period, agentId: string | null) {
  return sql`
        from hdt_tickets t
        join hdt_ticket_messages m on m.ticket_id = t.ticket_id
       where t.status in ('resolved', 'closed') and t.merged_into_id is null
         and t.resolved_on >= ${period.from.toISOString()}::timestamptz and t.resolved_on < ${period.to.toISOString()}::timestamptz
         and m.author_type = 'staff' and m.author_id is not null and not m.is_internal and not m.is_auto
         ${agentId ? sql`and m.author_id = ${agentId}::uuid` : sql``}`;
}

// Оба числа по одной дате решения и до ограничения размера выборки.
export async function qaCoverageTx(tx: Tx, period: Period) {
  const { rows } = await tx.execute<{ total: number; checked: number }>(sql`
    with pairs as (
      select distinct t.ticket_id, m.author_id as agent_id
      ${eligiblePairs(period, null)}
    )
    select count(*)::int total, count(q.review_id)::int checked
    from pairs p left join hdt_qa_reviews q using (ticket_id, agent_id)`);
  return rows[0]!;
}

export type QaSampleRow = { ticketId: string; number: number; title: string; agentId: string; csatScore: number | null; replies: number; resolvedOn: Date };

/** Обращения на проверку за период (по дате решения). agentId: только этот сотрудник. */
export async function qaSampleTx(tx: Tx, period: Period, agentId: string | null, mode = 'risk'): Promise<QaSampleRow[]> {
  const priority = mode === 'risk' ? sql`(r.csat_score is not null and r.csat_score <= 3) desc,` : sql``;
  const slice = mode === 'baseline' ? sql`r.queue, r.source,` : sql``;
  const rows = await tx.execute<{ ticket_id: string; number: string; title: string; agent_id: string; csat_score: number | null; replies: string; resolved_on: string }>(sql`
    with replied as (
      select t.ticket_id, t.queue,t.source,t.number, t.title, t.csat_score, t.resolved_on, m.author_id as agent_id, count(*) as replies
        ${eligiblePairs(period, agentId)}
         ${mode === 'repeat' ? sql`and exists (select 1 from hdt_repeat_reviews v where v.ticket_id=t.ticket_id
           and v.verdict='same' and v.expires_on>now())` : sql``}
         and not exists (select 1 from hdt_qa_reviews q where q.ticket_id = t.ticket_id and q.agent_id = m.author_id)
       group by t.ticket_id, t.number, t.title, t.csat_score, t.resolved_on, m.author_id
    ), ranked as (
      select r.*, row_number() over (partition by ${slice} r.agent_id order by ${priority} md5(r.ticket_id::text)) as rn
        from replied r
    )
    select ticket_id, number, title, agent_id, csat_score, replies, resolved_on from ranked
     where rn <= ${QA_SAMPLE_PER_AGENT}
     order by rn, agent_id, ticket_id
     limit ${QA_SAMPLE_MAX}`);
  return rows.rows.map((row) => ({
    ticketId: row.ticket_id,
    number: Number(row.number),
    title: row.title,
    agentId: row.agent_id,
    csatScore: row.csat_score === null ? null : Number(row.csat_score),
    replies: Number(row.replies),
    resolvedOn: new Date(row.resolved_on),
  }));
}

export type QaReviewRow = QaPoints & { reviewId: string; ticketId: string; number: number; title: string; agentId: string; reviewerId: string; critical: boolean; score: number; comment: string | null; reviewedOn: Date };

const reviewColumns = {
  reviewId: qaReviews.reviewId,
  ticketId: qaReviews.ticketId,
  number: tickets.number,
  title: tickets.title,
  agentId: qaReviews.agentId,
  reviewerId: qaReviews.reviewerId,
  understood: qaReviews.understood,
  correct: qaReviews.correct,
  clarity: qaReviews.clarity,
  tone: qaReviews.tone,
  process: qaReviews.process,
  critical: qaReviews.critical,
  score: qaReviews.score,
  comment: qaReviews.comment,
  reviewedOn: qaReviews.modifiedOn,
};

/** Проверки периода (по дате последнего изменения), новые сверху. Сотрудник без права проверки видит только свои (RLS). */
export function qaReviewsTx(tx: Tx, period: Period, agentId: string | null, limit: number): Promise<QaReviewRow[]> {
  return tx
    .select(reviewColumns)
    .from(qaReviews)
    .innerJoin(tickets, eq(tickets.ticketId, qaReviews.ticketId))
    .where(and(gte(qaReviews.modifiedOn, period.from), lt(qaReviews.modifiedOn, period.to), agentId ? eq(qaReviews.agentId, agentId) : undefined))
    .orderBy(desc(qaReviews.modifiedOn), desc(qaReviews.reviewId))
    .limit(limit);
}

export type QaTarget = { ticketId: string; orgId: string; number: number; title: string; status: string; replies: { messageId: string; body: string; createdOn: Date }[]; review: QaReviewRow | null };

/** Обращение и ответы клиенту одного сотрудника для формы проверки. Нет обращения или ответов: null. */
export async function qaTargetTx(tx: Tx, number: number, agentId: string, repliesLimit: number): Promise<QaTarget | null> {
  const [ticket] = await tx.select({ ticketId: tickets.ticketId, orgId: tickets.orgId, number: tickets.number, title: tickets.title, status: tickets.status }).from(tickets).where(eq(tickets.number, number)).limit(1);
  if (!ticket) return null;
  const replies = await tx
    .select({ messageId: ticketMessages.messageId, body: ticketMessages.body, createdOn: ticketMessages.createdOn })
    .from(ticketMessages)
    .where(and(eq(ticketMessages.ticketId, ticket.ticketId), eq(ticketMessages.authorId, agentId), eq(ticketMessages.authorType, 'staff'), eq(ticketMessages.isInternal, false), eq(ticketMessages.isAuto, false)))
    .orderBy(ticketMessages.createdOn, ticketMessages.messageId)
    .limit(repliesLimit);
  if (replies.length === 0) return null;
  const [review] = await tx
    .select(reviewColumns)
    .from(qaReviews)
    .innerJoin(tickets, eq(tickets.ticketId, qaReviews.ticketId))
    .where(and(eq(qaReviews.ticketId, ticket.ticketId), eq(qaReviews.agentId, agentId)))
    .limit(1);
  return { ...ticket, replies, review: review ?? null };
}

export type QaReviewInput = QaPoints & { number: number; agentId: string; critical: boolean; comment: string | null };

/**
 * Сохранить проверку (новую или исправление). Обращение должно быть решено или закрыто, у сотрудника должны быть
 * ответы клиенту; свои ответы не проверяют. Исправивший становится проверяющим.
 */
export async function saveQaReviewTx(actor: StaffActor, input: QaReviewInput): Promise<void> {
  if (input.agentId === actor.userId) throw new HdtError('forbidden');
  await withActor(actor, async (tx) => {
    const target = await qaTargetTx(tx, input.number, input.agentId, 1);
    if (!target) throw new HdtError('not_found');
    if (target.status !== 'resolved' && target.status !== 'closed') throw new HdtError('invalid_input');
    const points = { understood: input.understood, correct: input.correct, clarity: input.clarity, tone: input.tone, process: input.process };
    const score = qaScore(points, input.critical);
    const values = { ...points, critical: input.critical, score, comment: input.comment, reviewerId: actor.userId };
    await tx
      .insert(qaReviews)
      .values({ ticketId: target.ticketId, agentId: input.agentId, ...values })
      .onConflictDoUpdate({ target: [qaReviews.ticketId, qaReviews.agentId], set: values });
    await writeAudit(tx, { action: 'qa.reviewed', objectType: 'ticket', objectId: target.ticketId, orgId: target.orgId, diff: { agentId: input.agentId, score, critical: input.critical, updated: target.review !== null } });
  });
}
