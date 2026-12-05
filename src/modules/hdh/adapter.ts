import type { AccountKind, AccountStatus, MessagingKind } from './pref';

// Модуль hdh: интерфейс канала (ТЗ 19.15; план C0, решение 16). У каждого канала настоящая реализация и заглушка.
// Адаптер только приводит событие канала к общему виду и отправляет сообщение; выбор обращения, права, сроки и
// ответы AI живут в общем коде (CH-10). Добавлено к 19.15: fetchFile (CH-18) и retryAfterMs у ответа канала.

/** Аккаунт канала так, как его видит адаптер. Секрет берётся из переменной окружения по secretRef в момент запроса. */
export type ChannelAccount = {
  accountId: string;
  kind: AccountKind;
  name: string;
  config: Record<string, unknown>;
  secretRef: string | null;
  status: AccountStatus;
};

/** Входящее событие в общем виде (19.15). delivery: отметка доставки исходящего сообщения. */
export type InboundEvent = {
  externalEventId: string;
  /** Идентификатор самого сообщения в канале (ответ на него находит обращение). Нет: равен идентификатору события. */
  externalMessageId?: string;
  threadExternalId: string;
  threadKind: 'private' | 'group';
  sender: { externalId: string; displayName?: string; phone?: string };
  kind: 'text' | 'file' | 'voice' | 'button' | 'command' | 'delivery';
  text?: string;
  file?: { externalFileId: string; name?: string; size?: number; mime?: string };
  replyToExternalId?: string;
  command?: { name: string; arg?: string };
  /** Нажатая кнопка: данные, которые портал положил в кнопку. */
  button?: { data: string };
  /** Отметка доставки: сообщение канала и его новое состояние. */
  delivery?: { externalMessageId: string; status: 'sent' | 'delivered' | 'read' | 'failed'; reason?: string };
  occurredAt: Date;
};

/** Кнопка под сообщением: данные возвращаются событием button. */
export type OutboundButton = { text: string; data: string };

/** Исходящее сообщение в общем виде. Ссылка на портал идёт кнопкой, если канал умеет кнопки, иначе строкой текста. */
export type OutboundMessage = {
  threadExternalId: string;
  text: string;
  replyToExternalId?: string;
  buttons?: OutboundButton[];
  link?: { text: string; url: string };
  /** Ключ повторной отправки: строка очереди. Канал, который его принимает, не отправит повтор (19.7). */
  idempotencyKey: string;
};

/**
 * Ответ канала. sent: внешний идентификатор сообщения. retry: канал просит подождать ("слишком часто"), попытка не
 * тратится. blocked: канал больше не доставит в этот диалог (бот заблокирован). error: обычный сбой с повтором.
 */
export type SendResult =
  | { kind: 'sent'; externalMessageId: string }
  | { kind: 'retry'; retryAfterMs: number }
  | { kind: 'blocked'; reason: string }
  | { kind: 'error'; reason: string };

export type ChannelCapabilities = { buttons: boolean; readReceipts: boolean; maxFileMb: number; replyWindowHours?: number };

export interface ChannelAdapter {
  kind: MessagingKind;
  /**
   * Подпись или секрет запроса. body: тело как пришло, уже прочитанное с пределом 256 КБ (подпись WhatsApp и других
   * каналов считается по сырому телу). Любая ошибка: false, обработчик отвечает одинаково (C-T1).
   */
  verifyWebhook(req: Request, account: ChannelAccount, body: string): Promise<boolean>;
  /** Идентификатор события для обработки ровно один раз (CH-13). null: тело не похоже на событие канала. */
  eventId(raw: unknown): string | null;
  /** Общий вид события. Пустой список: событие канала, которое портал не обрабатывает. */
  parse(raw: unknown): InboundEvent[];
  /** Отправка. Вызывает фоновый процесс из очереди исходящих. */
  send(account: ChannelAccount, out: OutboundMessage): Promise<SendResult>;
  /** Файл входящего сообщения, не больше maxBytes. Больше предела или нет файла: null. */
  fetchFile(account: ChannelAccount, externalFileId: string, maxBytes: number): Promise<{ data: Uint8Array; mime: string | null } | null>;
  capabilities: ChannelCapabilities;
}
