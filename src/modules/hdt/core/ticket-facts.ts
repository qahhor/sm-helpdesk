import 'server-only';
import { eq } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { TicketStatus, TicketType } from '../pref';
import { tickets } from '../schema';

// Модуль hdt, слой core: сведения обращения для боковых блоков страницы сотрудника (аудит удобства 06.12.2026, П3;
// решение 0319). Страница читает обращение один раз (getAgentTicket, вся строка под актором сотрудника) и отдаёт
// блокам эти сведения; блоки больше не перечитывают hdt_tickets каждый в своей транзакции. Только поля, которые
// нужны блокам: тема, описание, язык, модуль, сигнатура, код и текст ошибки контекста, статус, ссылки на проблему,
// решение и отметку "ответ уже был в знаниях", состояние помощника. Клиенту сведения не отдаются.

export type TicketFacts = {
  ticketId: string;
  number: number;
  orgId: string;
  title: string;
  description: string;
  locale: string;
  moduleId: string | null;
  errorSignature: string | null;
  /** Код и текст ошибки из контекста Smartup; не строка: null. */
  errorCode: string | null;
  errorText: string | null;
  type: TicketType;
  status: TicketStatus;
  createdOn: Date;
  mergedIntoId: string | null;
  solutionId: string | null;
  knownProblemId: string | null;
  knowledgeArticleId: string | null;
  knowledgeMarkedBy: string | null;
  knowledgeMarkedOn: Date | null;
  aiState: string;
  aiReplyCount: number;
  aiHandoffReason: string | null;
  aiHandoffOn: Date | null;
  /** Источник обращения: предел ответов помощника по каналу (HDA2, У8). */
  source: string;
};

const columns = {
  ticketId: tickets.ticketId,
  number: tickets.number,
  orgId: tickets.orgId,
  title: tickets.title,
  description: tickets.description,
  locale: tickets.locale,
  moduleId: tickets.moduleId,
  errorSignature: tickets.errorSignature,
  context: tickets.context,
  type: tickets.type,
  status: tickets.status,
  createdOn: tickets.createdOn,
  mergedIntoId: tickets.mergedIntoId,
  solutionId: tickets.solutionId,
  knownProblemId: tickets.knownProblemId,
  knowledgeArticleId: tickets.knowledgeArticleId,
  knowledgeMarkedBy: tickets.knowledgeMarkedBy,
  knowledgeMarkedOn: tickets.knowledgeMarkedOn,
  aiState: tickets.aiState,
  aiReplyCount: tickets.aiReplyCount,
  aiHandoffReason: tickets.aiHandoffReason,
  aiHandoffOn: tickets.aiHandoffOn,
  source: tickets.source,
};

type FactsRow = { [K in keyof typeof columns]: (typeof tickets.$inferSelect)[K] };

/** Сведения из уже прочитанной строки обращения: без запроса к базе. */
export function ticketFactsOf(row: FactsRow): TicketFacts {
  const context = (row.context ?? {}) as { errorCode?: unknown; errorText?: unknown };
  return {
    ticketId: row.ticketId,
    number: row.number,
    orgId: row.orgId,
    title: row.title,
    description: row.description,
    locale: row.locale,
    moduleId: row.moduleId,
    errorSignature: row.errorSignature,
    errorCode: typeof context.errorCode === 'string' ? context.errorCode : null,
    errorText: typeof context.errorText === 'string' ? context.errorText : null,
    type: row.type,
    status: row.status,
    createdOn: row.createdOn,
    mergedIntoId: row.mergedIntoId,
    solutionId: row.solutionId,
    knownProblemId: row.knownProblemId,
    knowledgeArticleId: row.knowledgeArticleId,
    knowledgeMarkedBy: row.knowledgeMarkedBy,
    knowledgeMarkedOn: row.knowledgeMarkedOn,
    aiState: row.aiState,
    aiReplyCount: row.aiReplyCount,
    aiHandoffReason: row.aiHandoffReason,
    aiHandoffOn: row.aiHandoffOn,
    source: row.source,
  };
}

/**
 * Сведения обращения по идентификатору или номеру в транзакции вызывающего (под его актором). Для прежних функций
 * блоков, которые вызывают не со страницы (инструменты, задачи, тесты). Нет обращения или оно не видно: null.
 */
export async function ticketFactsTx(tx: Tx, key: { ticketId: string } | { number: number }): Promise<TicketFacts | null> {
  const [row] = await tx
    .select(columns)
    .from(tickets)
    .where('ticketId' in key ? eq(tickets.ticketId, key.ticketId) : eq(tickets.number, key.number))
    .limit(1);
  return row ? ticketFactsOf(row) : null;
}
