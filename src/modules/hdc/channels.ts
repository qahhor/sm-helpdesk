import 'server-only';
import type { Tx } from '@/db/client';

// Модуль hdc: интерфейсы каналов связи для нижних модулей (веха C0; решение 0039, аудит 23.11.2026, находка A1).
// Каналы ведёт модуль hdh, который стоит выше уведомлений (hdn) и обращений (hdt). Очереди исходящих нужно отправить
// строку в диалог канала, а ответу сотрудника поставить такую строку в своей транзакции. Интерфейсы объявлены здесь,
// реализацию даёт hdh, соединяет их src/wiring.ts.

/** Строка очереди для диалога канала так, как её видит отправитель. Текст ответа берётся из сообщения обращения. */
export type ThreadOutboxRow = {
  outboxId: string;
  threadId: string;
  ticketId: string | null;
  messageId: string | null;
  template: string;
  payload: Record<string, unknown>;
  locale: 'ru' | 'uz' | 'en' | null;
};

/**
 * Итог отправки в канал. retry: канал просит подождать, попытка не тратится. blocked: канал больше не доставит в
 * этот диалог, повторов нет. skipped: отправлять нечего (сообщение удалено, канала нет).
 */
export type ThreadSendOutcome =
  | { kind: 'sent'; externalId: string }
  | { kind: 'retry'; retryAfterMs: number }
  | { kind: 'blocked'; reason: string }
  | { kind: 'skipped' }
  /** Ответ ждёт окна канала (WhatsApp вне суточного окна, веха C5): строка в waiting до нового сообщения клиента. */
  | { kind: 'wait' };

export interface ThreadSender {
  send(row: ThreadOutboxRow): Promise<ThreadSendOutcome>;
}

/** Ответ AI-помощника решением для канала: заголовок и строки шагов опубликованного решения, номер статьи. */
export type AiChannelAnswer = {
  solutionTitle: string;
  lines: string[];
  articleNumber: number;
  linked: boolean;
  /** Уточняющий вопрос (веха C4, CH-44): заголовки двух решений-вариантов, кнопки строит канал. */
  clarify?: string[];
};

/** Ответ сотрудника в выбранный канал (CH-11): строка очереди в транзакции ответа. null: канал недоступен. */
export interface ReplyChannels {
  /** visibility: видимость обращения; в группу проекта уходит только обращение с видимостью "организация" (C2). */
  enqueueReplyTx(tx: Tx, input: { ticketId: string; authorId: string; messageId: string; threadId: string; locale: 'ru' | 'uz' | 'en'; visibility?: 'org' | 'private'; orgId?: string }): Promise<{ outboxId: string } | null>;
  /**
   * Ответ AI-помощника решением в канал последнего сообщения клиента (веха C1, CH-23; план C1, решение 8). Текст
   * собирается из опубликованного решения (заголовок и шаги, как в письме), под ним кнопки "Помогло", "Не помогло",
   * "Нужен сотрудник". Канала нет или он недоступен: null.
   */
  enqueueAiReplyTx(tx: Tx, input: { ticketId: string; authorId: string; messageId: string; locale: 'ru' | 'uz' | 'en'; answer: AiChannelAnswer; visibility?: 'org' | 'private'; orgId?: string }): Promise<{ outboxId: string } | null>;
  /**
   * Шаблон "есть ответ" в WhatsApp автору с согласием (веха C5, CH-35): по обращению, которое не ведётся в WhatsApp.
   * Нет номера, привязки или канал выключен: null.
   */
  enqueueAnswerNoticeTx(tx: Tx, input: { ticketId: string; userId: string; number: number; locale: 'ru' | 'uz' | 'en' }): Promise<{ outboxId: string } | null>;
  /**
   * Смена статуса в цепочку обращения в группе проекта (веха C2, CH-28; SC2): "решено", "закрыто". Только группы,
   * где обращение создано, и только обращение с видимостью "организация".
   */
  enqueueGroupStatusTx(tx: Tx, input: { ticketId: string; number: number; status: 'resolved' | 'closed'; visibility: 'org' | 'private'; orgId: string }): Promise<void>;
}

const shared = globalThis as typeof globalThis & { __hubThreadSender?: ThreadSender; __hubReplyChannels?: ReplyChannels };

export function registerThreadSender(sender: ThreadSender): void {
  shared.__hubThreadSender = sender;
}

export function registerReplyChannels(channels: ReplyChannels): void {
  shared.__hubReplyChannels = channels;
}

/** Отправитель в каналы. Не подключён: ошибка запуска, а не тихая потеря ответа. */
export function threadSender(): ThreadSender {
  if (!shared.__hubThreadSender) throw new Error('Отправка в каналы не подключена: точка входа процесса должна импортировать src/wiring.ts');
  return shared.__hubThreadSender;
}

export function replyChannels(): ReplyChannels {
  if (!shared.__hubReplyChannels) throw new Error('Каналы ответа не подключены: точка входа процесса должна импортировать src/wiring.ts');
  return shared.__hubReplyChannels;
}
