import 'server-only';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { type ClientActor, withActor } from '@/db/with-actor';
import { unreadTicketReplies } from '@/modules/hdn/api/notifications';
import { ticketMessages, tickets } from '../schema';

// Модуль hdt, слой api: превью нового ответа у свёрнутой кнопки виджета (план GAP1, пункт CR-2; решение 0521).
//
// Число обращений с непрочитанным ответом и последний ответ: номер обращения и первая строка публичного сообщения
// поддержки или Теза. Всё читается под актором клиента из токена виджета: чужое обращение политика RLS не отдаст, а
// внутреннюю заметку отсекает условие is_internal. Текст режется здесь и ещё раз в загрузчике.

/** Длина строки превью, знаков. */
export const REPLY_PEEK_MAX = 140;
const REPLY_AUTHORS = ['staff', 'ai', 'system'] as const;

export type ReplyPeek = { count: number; number: number | null; text: string | null };

/** Первая непустая строка без разметки Markdown, пробелы схлопнуты, не длиннее REPLY_PEEK_MAX. */
export function peekLine(body: string): string | null {
  const line = body
    .split('\n')
    .map((part) => part.replace(/[*_`#>~[\]]/g, '').replace(/\s+/g, ' ').trim())
    .find((part) => part !== '');
  if (!line) return null;
  return line.length > REPLY_PEEK_MAX ? `${line.slice(0, REPLY_PEEK_MAX - 3).trimEnd()}...` : line;
}

export async function replyPeek(actor: ClientActor): Promise<ReplyPeek> {
  const { tickets: count, latest } = await unreadTicketReplies(actor);
  if (count === 0 || latest === null) return { count, number: null, text: null };
  const [last] = await withActor(actor, (tx) =>
    tx
      .select({ body: ticketMessages.body })
      .from(ticketMessages)
      .innerJoin(tickets, eq(tickets.ticketId, ticketMessages.ticketId))
      .where(and(eq(tickets.number, latest), eq(ticketMessages.isInternal, false), inArray(ticketMessages.authorType, [...REPLY_AUTHORS])))
      .orderBy(desc(ticketMessages.createdOn), desc(ticketMessages.messageId))
      .limit(1),
  );
  // Обращение не видно (ушёл из организации, видимость сужена): ни номера, ни текста, только число.
  if (!last) return { count, number: null, text: null };
  return { count, number: latest, text: peekLine(last.body) };
}
