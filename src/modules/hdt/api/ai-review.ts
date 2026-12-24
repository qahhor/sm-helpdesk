import 'server-only';
import { and, desc, eq, gt, inArray, isNotNull, lt, sql } from 'drizzle-orm';
import * as z from 'zod';
import { searchText } from '@/db/search';
import { ticketSearchNumber } from '@/lib/ticket-ref';
import { withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdu/api';
import { ticketMessages, tickets } from '../schema';
import { requireStaff } from '../guard';

// Модуль hdt, слой api: данные обращений для разбора ответов помощника (план M5b, задача 8; FR-AI-16). Только
// сотрудники; модуль hda по ним находит строку журнала вызова и показывает список разбора.

/** Подзапрос той же транзакции withActor. Поиск по обращению работает до подсчёта и листания. */
export function reviewTicketIds(ctx: StaffContext, query?: string) {
  requireStaff(ctx);
  const number = query ? ticketSearchNumber(query, true) : null;
  const match = number ? eq(tickets.number, number) : query ? searchText(tickets.title, query) : undefined;
  return sql`select ${tickets.ticketId} from ${tickets} ${match ? sql`where ${match}` : sql``}`;
}

export type AiMessageRef = { messageId: string; ticketId: string; orgId: string; number: number; createdOn: Date; runId: string | null };

/** Сообщение помощника с ответом решением или вопросом. Иное сообщение (клиента, передача, подтверждение): null. */
export async function aiAnswerMessage(ctx: StaffContext, messageId: string): Promise<AiMessageRef | null> {
  requireStaff(ctx);
  const id = z.uuid().safeParse(messageId);
  if (!id.success) return null;
  const [row] = await withActor(ctx.actor, (tx) =>
    tx
      .select({ messageId: ticketMessages.messageId, ticketId: ticketMessages.ticketId, orgId: ticketMessages.orgId, number: tickets.number, createdOn: ticketMessages.createdOn, runId: sql<string | null>`${ticketMessages.aiPayload} ->> 'runId'` })
      .from(ticketMessages)
      .innerJoin(tickets, eq(tickets.ticketId, ticketMessages.ticketId))
      .where(and(eq(ticketMessages.messageId, id.data), eq(ticketMessages.authorType, 'ai'), sql`${ticketMessages.aiPayload} ->> 'kind' in ('answer', 'clarify')`))
      .limit(1),
  );
  return row ?? null;
}

/** Номер, оценка и причина передачи обращений по идентификаторам: строки списка разбора (HDA2, У6). */
export async function ticketsForAiReview(ctx: StaffContext, ticketIds: readonly string[]): Promise<Map<string, { number: number; title: string; rating: number | null; aiHandoffReason: string | null }>> {
  requireStaff(ctx);
  if (ticketIds.length === 0) return new Map();
  const rows = await withActor(ctx.actor, (tx) =>
    tx
      .select({ ticketId: tickets.ticketId, number: tickets.number, title: tickets.title, rating: tickets.csatScore, aiHandoffReason: tickets.aiHandoffReason })
      .from(tickets)
      .where(inArray(tickets.ticketId, [...new Set(ticketIds)])),
  );
  return new Map(rows.map((r) => [r.ticketId, { number: r.number, title: r.title, rating: r.rating, aiHandoffReason: r.aiHandoffReason }]));
}

const runRefs = z.array(z.strictObject({ runId: z.uuid(), ticketId: z.uuid(), createdOn: z.date() })).max(200);

/**
 * Сообщение помощника для каждого вызова списка разбора (HDA2, У6): по идентификатору вызова в сообщении (HDA2, К4), у
 * сообщений до HDA2 ответ или вопрос того же обращения, ближайший по времени к вызову. Не нашлось: вызова нет в карте.
 */
type ReviewMessage = {messageId: string; solution: {id: string; number: number} | null};
export async function aiMessagesOfRuns(ctx: StaffContext, runs: readonly { runId: string; ticketId: string; createdOn: Date }[]): Promise<Map<string, ReviewMessage>> {
  requireStaff(ctx);
  const parsed = runRefs.safeParse(runs);
  if (!parsed.success || parsed.data.length === 0) return new Map();
  const rows = await withActor(ctx.actor, (tx) =>
    tx
      .select({ messageId: ticketMessages.messageId, ticketId: ticketMessages.ticketId, createdOn: ticketMessages.createdOn, payload: ticketMessages.aiPayload, runId: sql<string | null>`${ticketMessages.aiPayload} ->> 'runId'` })
      .from(ticketMessages)
      .where(
        and(
          inArray(ticketMessages.ticketId, [...new Set(parsed.data.map((r) => r.ticketId))]),
          eq(ticketMessages.authorType, 'ai'),
          sql`${ticketMessages.aiPayload} ->> 'kind' in ('answer', 'clarify')`,
        ),
      ),
  );
  const result = new Map<string, ReviewMessage>();
  for (const run of parsed.data) {
    const own = rows.find((m) => m.ticketId === run.ticketId && m.runId === run.runId);
    const nearest = rows
      .filter((m) => m.ticketId === run.ticketId && m.runId === null)
      .sort((a, b) => Math.abs(a.createdOn.getTime() - run.createdOn.getTime()) - Math.abs(b.createdOn.getTime() - run.createdOn.getTime()))[0];
    const found = own ?? nearest;
    if (found) {
      const answer = found.payload;
      result.set(run.runId, {
        messageId: found.messageId,
        solution: answer?.kind === 'answer' ? {id:answer.articleId, number:answer.articleNumber} : null,
      });
    }
  }
  return result;
}

/** Обращения с ответами помощника и оценкой ниже 4 за последние дни (список разбора, FR-AI-16). */
export async function lowRatedAiTickets(ctx: StaffContext, sinceDays = 90, limit = 100): Promise<string[]> {
  requireStaff(ctx);
  const rows = await withActor(ctx.actor, (tx) =>
    tx
      .select({ ticketId: tickets.ticketId })
      .from(tickets)
      .where(and(isNotNull(tickets.csatScore), lt(tickets.csatScore, 4), gt(tickets.aiReplyCount, 0), sql`${tickets.createdOn} > now() - make_interval(days => ${sinceDays})`))
      // Новые первыми (HDA1, часть Д): без порядка предел 100 брал случайные строки.
      .orderBy(desc(tickets.createdOn))
      .limit(limit),
  );
  return rows.map((r) => r.ticketId);
}
