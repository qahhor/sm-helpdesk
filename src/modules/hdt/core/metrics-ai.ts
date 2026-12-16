import 'server-only';
import { and, eq, inArray, isNotNull, isNull, type SQL, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { helpLinkNumbers } from '../knowledge-share';
import { ticketMessages, tickets } from '../schema';
import { count, counters, inPeriod, type Range } from './metrics';

// Модуль hdt, слой core: показатели AI-помощника, сводка пилота и доля решений из базы знаний. Вынесено из
// metrics.ts (HDT2, К21); определения периода и счётчиков общие, в metrics.ts.

// --- Показатели AI-помощника (план M5b, задача 10; FR-MET-06, FR-AI-18) ---

export type AssistantTicketStats = {
  handled: number;
  resolvedByAi: number;
  handoffs: { reason: string; count: number }[];
  /** Секунды от создания до первого сообщения помощника, по обращениям помощника периода. */
  firstReplySeconds: number[];
  csatCount: number;
  csatSum: number;
  reopenedAfterHelped: number;
};

/**
 * Обращения периода (по дате создания, индекс hdt_tickets_i25), которые вёл помощник: решено помощником, передачи по
 * причинам, время первого ответа помощника (сообщения по индексу hdt_ticket_messages_i1), оценки решённых помощником,
 * открытые заново после "Помогло" (событие ai_feedback "helped", после него переход из "Решено" в работу).
 */
export async function assistantStatsTx(
  tx: Tx,
  range: Range,
): Promise<AssistantTicketStats> {
  const scope = and(
    inPeriod(range),
    sql`${tickets.aiState} <> 'none'`,
    isNull(tickets.mergedIntoId),
  );
  const [totals] = await tx
    .select({
      handled: sql<number>`count(*)::int`,
      resolvedByAi: sql<number>`count(*) filter (where ${tickets.aiState} = 'resolved_by_ai')::int`,
      csatCount: sql<number>`count(${tickets.csatScore}) filter (where ${tickets.aiState} = 'resolved_by_ai')::int`,
      csatSum: sql<number>`coalesce(sum(${tickets.csatScore}) filter (where ${tickets.aiState} = 'resolved_by_ai'), 0)::int`,
      reopened: sql<number>`count(*) filter (where exists (
        select 1 from hdt_ticket_events h join hdt_ticket_events r on r.ticket_id = h.ticket_id and r.created_on > h.created_on
         where h.ticket_id = hdt_tickets.ticket_id and h.kind = 'ai_feedback' and h.payload ->> 'choice' = 'helped'
           and r.kind = 'status' and r.payload ->> 'from' = 'resolved' and r.payload ->> 'to' <> 'closed'))::int`,
    })
    .from(tickets)
    .where(scope);
  const handoffs = await tx
    .select({
      reason: sql<string>`${tickets.aiHandoffReason}`,
      count: sql<number>`count(*)::int`,
    })
    .from(tickets)
    .where(and(scope, isNotNull(tickets.aiHandoffReason)))
    .groupBy(tickets.aiHandoffReason)
    .orderBy(tickets.aiHandoffReason);
  const firsts = await tx
    .select({
      seconds: sql<number>`extract(epoch from (select min(m.created_on) from hdt_ticket_messages m where m.ticket_id = hdt_tickets.ticket_id and m.author_type = 'ai') - hdt_tickets.created_on)::float`,
    })
    .from(tickets)
    .where(scope);
  return {
    handled: totals?.handled ?? 0,
    resolvedByAi: totals?.resolvedByAi ?? 0,
    handoffs,
    firstReplySeconds: firsts.flatMap((r) =>
      r.seconds === null ? [] : [Number(r.seconds)],
    ),
    csatCount: totals?.csatCount ?? 0,
    csatSum: totals?.csatSum ?? 0,
    reopenedAfterHelped: totals?.reopened ?? 0,
  };
}

// --- Сводка пилота (план M9, задача 3, решение 13; ТЗ 16.7) ---

export type PilotCounters = {
  /** Обращения пилотных организаций, созданные в периоде, без дублей. */
  total: number;
  /** Из них заведены сотрудником с отметкой "откуда пришло" (пришли мимо портала). */
  bypass: number;
  telegram: number;
  firstResponseTotal: number;
  firstResponseOk: number;
  resolutionTotal: number;
  resolutionOk: number;
  rated: number;
  csatHigh: number;
  /** Обращения, которые вёл помощник, и решённые им без сотрудника (FR-MET-06). */
  aiHandled: number;
  aiResolved: number;
};

/**
 * Счётчики сводки пилота одним запросом по обращениям периода пилотных организаций. Определения те же, что у сводки
 * показателей (сроки, оценки) и показателей помощника (assistantStatsTx); дубли не считаются нигде.
 */
export async function pilotCountersTx(
  tx: Tx,
  range: Range,
  orgIds: readonly string[],
  now: Date,
): Promise<PilotCounters> {
  const all = counters(now);
  const [row] = await tx
    .select({
      total: count(),
      bypass: count(isNotNull(tickets.intakeChannel)),
      telegram: count(eq(tickets.intakeChannel, 'telegram')),
      firstResponseTotal: all.firstResponseTotal,
      firstResponseOk: all.firstResponseOk,
      resolutionTotal: all.resolutionTotal,
      resolutionOk: all.resolutionOk,
      rated: all.rated,
      csatHigh: all.csatHigh,
      aiHandled: count(sql`${tickets.aiState} <> 'none'`),
      aiResolved: count(sql`${tickets.aiState} = 'resolved_by_ai'`),
    })
    .from(tickets)
    .where(
      and(
        inPeriod(range),
        inArray(tickets.orgId, [...orgIds]),
        isNull(tickets.mergedIntoId),
      ),
    );
  return (
    row ?? {
      total: 0,
      bypass: 0,
      telegram: 0,
      firstResponseTotal: 0,
      firstResponseOk: 0,
      resolutionTotal: 0,
      resolutionOk: 0,
      rated: 0,
      csatHigh: 0,
      aiHandled: 0,
      aiResolved: 0,
    }
  );
}

// --- Второе число решения ТЗ 83 (план W9, задача 4, решение 0184) ---

/** Обращение-вопрос основания: решение помощника, отметка сотрудника и номера решений из ссылок в ответах клиенту. */
export type KnowledgeBaseRow = {
  ticketId: string;
  createdOn: Date;
  solutionId: string | null;
  knowledgeArticleId: string | null;
  links: number[];
};

/**
 * Основание доли вопросов с готовым ответом и признаки (б) и (г): обращения пилотных организаций с типом question,
 * созданные в периоде, без дублей (фильтры те же, что у pilotCountersTx), и номера решений из ссылок {HUB_URL}/.../
 * help/a/{номер} в публичных сообщениях сотрудников этих обращений. Сообщения отбираются по обращениям основания (их
 * сотни за месяц пилота), а не по всем сообщениям; тексты наружу не уходят, только номера.
 */
export async function knowledgeShareCountersTx(
  tx: Tx,
  range: Range,
  orgIds: readonly string[],
  hubUrl: string,
): Promise<KnowledgeBaseRow[]> {
  const base = and(
    inPeriod(range),
    inArray(tickets.orgId, [...orgIds]),
    isNull(tickets.mergedIntoId),
    eq(tickets.type, 'question'),
  ) as SQL;
  const rows = await tx
    .select({
      ticketId: tickets.ticketId,
      createdOn: tickets.createdOn,
      solutionId: tickets.solutionId,
      knowledgeArticleId: tickets.knowledgeArticleId,
    })
    .from(tickets)
    .where(base);
  if (rows.length === 0) return [];
  const messages = await tx
    .select({ ticketId: ticketMessages.ticketId, body: ticketMessages.body })
    .from(ticketMessages)
    .where(
      and(
        inArray(
          ticketMessages.ticketId,
          tx.select({ id: tickets.ticketId }).from(tickets).where(base),
        ),
        eq(ticketMessages.authorType, 'staff'),
        eq(ticketMessages.isInternal, false),
        sql`${ticketMessages.body} like '%/help/a/%'`,
      ),
    );
  const links = new Map<string, number[]>();
  for (const m of messages)
    links.set(m.ticketId, [
      ...new Set([
        ...(links.get(m.ticketId) ?? []),
        ...helpLinkNumbers(m.body, hubUrl),
      ]),
    ]);
  return rows.map((r) => ({ ...r, links: links.get(r.ticketId) ?? [] }));
}
