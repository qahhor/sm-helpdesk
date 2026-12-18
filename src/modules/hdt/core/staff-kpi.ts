import 'server-only';
import { and, asc, eq, gte, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { ticketMessages, tickets } from '../schema';
import { breakdownTx, inPeriod, noProblem, ofLine, type Range } from './metrics';

// Модуль hdt, слой core: запросы показателей сотрудников (план INT1, шаг INT1-1, решение 0431).
//
// Определения те же, что у остальных "Показателей": обращения периода это обращения, СОЗДАННЫЕ в периоде, по индексу
// даты создания, исполнитель текущий (как срез нарушений, решение 0317). Решено, сроки и оценки считает тот же запрос,
// что у среза по исполнителю (breakdownTx). Отдельно:
// - открытые заново: у обращения есть переход статуса из "Решено" или "Закрыто" обратно в работу;
// - первый ответ: засчитывается автору первого публичного ответа сотрудника (не автоответа правила), а не исполнителю;
// - ответы и заметки: по дате сообщения в периоде, когда бы ни было создано обращение.
// Во вложенных запросах колонка обращения пишется с именем таблицы: ${tickets.ticketId} drizzle выводит без него, и
// внутри подзапроса имя уходит к его собственной таблице.

/** Сколько строк исполнителей читается: столько, сколько сотрудников. */
const ASSIGNEE_ROWS_MAX = 500;

export type AssigneeKpiCounters = {
  key: string;
  created: number;
  resolved: number;
  firstResponseTotal: number;
  firstResponseOk: number;
  resolutionTotal: number;
  resolutionOk: number;
  rated: number;
  csatAverage: number | null;
  csatHigh: number;
  reopened: number;
};

/** Счётчики обращений периода по текущему исполнителю; обращения без исполнителя не входят. */
export async function assigneeKpiTx(tx: Tx, range: Range, now: Date): Promise<AssigneeKpiCounters[]> {
  const rows = await breakdownTx(tx, range, 'assignee', now, { limit: ASSIGNEE_ROWS_MAX, offset: 0 });
  const reopened = await tx
    .select({
      key: sql<string | null>`${tickets.assigneeId}`,
      reopened: sql<number>`count(*) filter (where exists (
        select 1 from hdt_ticket_events e
         where e.ticket_id = hdt_tickets.ticket_id and e.kind = 'status'
           and e.payload ->> 'from' in ('resolved', 'closed') and e.payload ->> 'to' not in ('resolved', 'closed')))::int`,
    })
    .from(tickets)
    .where(and(inPeriod(range), isNull(tickets.mergedIntoId), isNotNull(tickets.assigneeId)))
    .groupBy(tickets.assigneeId);
  const reopenedOf = new Map(reopened.flatMap((row) => (row.key ? [[row.key, row.reopened] as const] : [])));
  return rows.flatMap((row) => (row.key ? [{ ...row, key: row.key, reopened: reopenedOf.get(row.key) ?? 0 }] : []));
}

export type FirstResponderRow = { authorId: string; createdOn: Date; firstRespondedOn: Date; priority: string };

/**
 * Обращения периода с первым ответом и автор первого публичного ответа сотрудника. Ответил первым помощник или
 * правило, а сотрудник позже: засчитывается сотруднику, время до первого ответа обращения (как в сводке). Не больше
 * limit строк, старые первыми.
 */
export async function firstRespondersTx(tx: Tx, range: Range, limit: number): Promise<FirstResponderRow[]> {
  const rows = await tx
    .select({
      authorId: sql<string | null>`(select m.author_id from hdt_ticket_messages m
         where m.ticket_id = hdt_tickets.ticket_id and m.author_type = 'staff' and not m.is_internal and not m.is_auto
         order by m.created_on, m.message_id limit 1)`,
      createdOn: tickets.createdOn,
      firstRespondedOn: tickets.firstRespondedOn,
      priority: tickets.priority,
    })
    .from(tickets)
    .where(and(inPeriod(range), isNotNull(tickets.firstRespondedOn), isNull(tickets.mergedIntoId)))
    .orderBy(asc(tickets.createdOn))
    .limit(limit);
  return rows.flatMap((row) => (row.authorId && row.firstRespondedOn ? [{ authorId: row.authorId, createdOn: row.createdOn, firstRespondedOn: row.firstRespondedOn, priority: row.priority }] : []));
}

// Интервал после передачи не зависит от того, чей ответ остановил часы SLA.
export async function handoffTimesTx(tx: Tx, range: Range) {
  const result = await tx.execute<{ author_id: string; n: number; minutes: number }>(sql`
    select m.author_id, count(*)::int n,
           percentile_cont(0.5) within group (order by extract(epoch from (m.created_on - hdt_tickets.ai_handoff_on)) / 60.0) minutes
    from hdt_tickets
    cross join lateral (
      select author_id, created_on from hdt_ticket_messages
      where ticket_id = hdt_tickets.ticket_id and author_type = 'staff' and not is_auto and not is_internal
        and created_on >= hdt_tickets.ai_handoff_on
      order by created_on, message_id limit 1
    ) m
    where ${inPeriod(range)} and ai_handoff_on is not null and merged_into_id is null and m.author_id is not null
    group by m.author_id`);
  return result.rows;
}

export type StaffActivityRow = { authorId: string; replies: number; notes: number };

/** Публичные ответы и внутренние заметки сотрудников, написанные в периоде (индекс hdt_ticket_messages_i5). */
export async function staffActivityTx(tx: Tx, range: Range): Promise<StaffActivityRow[]> {
  const rows = await tx
    .select({
      authorId: sql<string | null>`${ticketMessages.authorId}`,
      replies: sql<number>`(count(*) filter (where not ${ticketMessages.isInternal}))::int`,
      notes: sql<number>`(count(*) filter (where ${ticketMessages.isInternal}))::int`,
    })
    .from(ticketMessages)
    .innerJoin(tickets, eq(ticketMessages.ticketId, tickets.ticketId))
    .where(
      and(
        ofLine(range), noProblem(range),
        gte(ticketMessages.createdOn, range.from),
        lt(ticketMessages.createdOn, range.to),
        sql`${ticketMessages.authorType} = 'staff'`,
        sql`not ${ticketMessages.isAuto}`,
        isNotNull(ticketMessages.authorId),
      ),
    )
    .groupBy(ticketMessages.authorId);
  return rows.flatMap((row) => (row.authorId ? [{ authorId: row.authorId, replies: row.replies, notes: row.notes }] : []));
}
