import 'server-only';
import * as z from 'zod';
import { TICKET_STATUSES, TICKET_TYPES } from '../pref';
import type { TicketFacts } from '../core/ticket-facts';

// Модуль hdt, слой api: сведения обращения для боковых блоков страницы сотрудника (аудит удобства 06.12.2026, П3;
// решение 0319). Сведения строит getAgentTicket из строки, которую уже прочитал под актором сотрудника
// (AgentTicketView.facts). Функции блоков с окончанием For берут их вместо идентификатора или номера и обращение не
// перечитывают; свои данные (похожие обращения, решения, проблему, записи кода) они читают под актором, как раньше.
// Прежние функции по идентификатору или номеру остаются для инструментов, задач и тестов: читают сведения сами
// (ticketFactsTx) и идут тем же путём.

export type { TicketFacts } from '../core/ticket-facts';
export { ticketFactsTx } from '../core/ticket-facts';

const nullableText = z.string().nullable();
// Идентификаторы, кроме самого обращения, проверяются по форме (z.guid): их пишет база, а не запрос.
const id = z.guid();
const factsSchema = z.strictObject({
  ticketId: z.uuid(),
  number: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  orgId: id,
  title: z.string(),
  description: z.string(),
  locale: z.string(),
  moduleId: id.nullable(),
  errorSignature: nullableText,
  errorCode: nullableText,
  errorText: nullableText,
  type: z.enum(TICKET_TYPES),
  status: z.enum(TICKET_STATUSES),
  createdOn: z.date(),
  mergedIntoId: id.nullable(),
  solutionId: id.nullable(),
  knownProblemId: id.nullable(),
  knowledgeArticleId: id.nullable(),
  knowledgeMarkedBy: id.nullable(),
  knowledgeMarkedOn: z.date().nullable(),
  aiState: z.string(),
  aiReplyCount: z.number().int().nonnegative(),
  aiHandoffReason: nullableText,
  aiHandoffOn: z.date().nullable(),
  source: z.string(),
});

/**
 * Проверка формы сведений схемой Zod (каждая точка входа проверяет данные): функции блоков со сведениями отказывают
 * invalid_input своего модуля, если сведения не той формы. Сведения приходят только из загрузчика страницы.
 */
export function isTicketFacts(value: unknown): value is TicketFacts {
  return factsSchema.safeParse(value).success;
}
