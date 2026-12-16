import { ticketQuestion } from '@/ui/kb/search-client';

// Текст с главной кабинета в первое сообщение чата (HDT2, И20): "Чат с поддержкой" уносит описанное в ?q=, страница
// чата кладёт его в поле первого сообщения. Отправляет клиент сам: текст только подставляется.

/** Предел текста из адреса: столько же, сколько у причины и ответа клиента. */
const CHAT_FIRST_MAX = 2000;

export function chatHref(text: string): string {
  const q = ticketQuestion(text);
  return q ? `/chat?${new URLSearchParams({ q })}` : '/chat';
}

/** Текст первого сообщения из ?q=: первое значение, не длиннее предела. */
export function chatFirstBody(value: string | string[] | undefined): string {
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === 'string' ? first.slice(0, CHAT_FIRST_MAX) : '';
}
