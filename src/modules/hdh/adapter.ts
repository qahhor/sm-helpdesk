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
  /** Основной аккаунт вида (план EXT1-2, решение 0340). Нет в выборке: не основной. */
  isPrimary?: boolean;
};

/** Входящее событие в общем виде (19.15). delivery: отметка доставки исходящего сообщения. */
export type InboundEvent = {
  externalEventId: string;
  /** Идентификатор самого сообщения в канале (ответ на него находит обращение). Нет: равен идентификатору события. */
  externalMessageId?: string;
  threadExternalId: string;
  threadKind: 'private' | 'group';
  /**
   * Отправитель. phone: номер, который канал подтвердил как номер самого отправителя (Telegram: контакт с user_id
   * отправителя), в виде +цифры. languageCode: язык из настроек мессенджера (язык гостя, 19.7).
   */
  sender: { externalId: string; displayName?: string; phone?: string; languageCode?: string };
  /**
   * contact: человек поделился номером (веха C1, CH-08); sender.phone есть, только если номер его собственный.
   * membership: бота добавили в группу, удалили или изменили его права (веха C2); migrate: группа стала
   * супергруппой с новым идентификатором (migrateTo).
   */
  kind: 'text' | 'file' | 'voice' | 'button' | 'command' | 'delivery' | 'contact' | 'membership' | 'migrate';
  text?: string;
  file?: { externalFileId: string; name?: string; size?: number; mime?: string };
  replyToExternalId?: string;
  command?: { name: string; arg?: string };
  /** Нажатая кнопка: данные, которые портал положил в кнопку. */
  button?: { data: string };
  /** Отметка доставки: сообщение канала и его новое состояние. */
  delivery?: {
    externalMessageId: string;
    status: 'sent' | 'delivered' | 'read' | 'failed';
    reason?: string;
    /** Платное ли сообщение и его категория (WhatsApp, веха C5: учёт расходов CH-34). */
    billable?: boolean;
    category?: string;
  };
  /** Нажатие кнопки, на которое канал ждёт ответа (Telegram: callback_query.id). Адаптер снимает ожидание в ack. */
  ackId?: string;
  /** Пересланное сообщение (CH-29): кто написал исходное. externalUserId есть, если канал его раскрыл. */
  forwarded?: { externalUserId?: string; name?: string };
  /** Новое положение бота в группе (веха C2): member, administrator, left, kicked и другие значения канала. */
  membership?: { status: string };
  /** Новый идентификатор группы после перевода в супергруппу (веха C2). */
  migrateTo?: string;
  /** Упомянутые имена (без @, в нижнем регистре): упоминание бота в группе это явное действие (CH-25). */
  mentions?: string[];
  /** Сообщение, на которое ответили (веха C2: /ticket в ответ на сообщение клиента берёт его текст и автора). */
  replied?: { externalMessageId: string; sender: { externalId: string; displayName?: string; isBot: boolean }; text?: string; file?: { externalFileId: string; name?: string; size?: number; mime?: string } };
  /** Название группы (веха C2, экран каналов). */
  chatTitle?: string;
  occurredAt: Date;
};

/** Кнопка под сообщением: данные возвращаются событием button. */
/** row: номер строки кнопки (C3, долг C1): кнопки с одним номером идут рядом; без номера каждая своей строкой. */
export type OutboundButton = { text: string; data: string; row?: number };

/** Кнопка клавиатуры меню: текст или "Поделиться номером" (канал пришлёт контакт отправителя). */
export type MenuButton = { text: string; requestContact?: true };
/** Файл исходящего сообщения: уже прошёл антивирус и не больше предела канала (веха C1, решение 9). */
export type OutboundFile = { name: string; mime: string; data: Uint8Array };

/** Исходящее сообщение в общем виде. Ссылка на портал идёт кнопкой, если канал умеет кнопки, иначе строкой текста. */
export type OutboundMessage = {
  threadExternalId: string;
  text: string;
  replyToExternalId?: string;
  /** Кнопки под сообщением, каждая своей строкой. */
  buttons?: OutboundButton[];
  /** Подпись кнопки, которая открывает список выбора (WhatsApp, больше трёх вариантов; HDH1, Б3). */
  menu?: string;
  link?: { text: string; url: string };
  /** Клавиатура меню под полем ввода (веха C1, решение 6) или её снятие. Канал без клавиатуры её не показывает. */
  keyboard?: { rows: MenuButton[][] } | 'remove';
  /** Файлы после текста. Канал без файлов их не получает: outgoing заменяет их ссылкой на портал. */
  files?: OutboundFile[];
  /** Ключ повторной отправки: строка очереди. Канал, который его принимает, не отправит повтор (19.7). */
  idempotencyKey: string;
  /**
   * Утверждённый шаблон вместо текста (WhatsApp вне суточного окна, веха C5, CH-32): название, язык и значения
   * переменных по порядку. Канал без шаблонов такую строку не получает.
   */
  template?: { name: string; language: string; params: string[] };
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

/**
 * maxFileMb: предел входящего файла. sendFileMb: предел исходящего файла (нет: канал файлов не отправляет).
 * keyboard: канал показывает клавиатуру меню.
 */
export type ChannelCapabilities = { buttons: boolean; readReceipts: boolean; maxFileMb: number; sendFileMb?: number; keyboard?: boolean; replyWindowHours?: number };

export interface ChannelAdapter {
  kind: MessagingKind;
  /**
   * Подпись или секрет запроса. body: тело как пришло, уже прочитанное с пределом 256 КБ (подпись WhatsApp и других
   * каналов считается по сырому телу). Любая ошибка: false, обработчик отвечает одинаково (C-T1).
   */
  verifyWebhook(req: Request, account: ChannelAccount, body: string): Promise<boolean>;
  /** Идентификатор события для обработки ровно один раз (CH-13). null: тело не похоже на событие канала. */
  eventId(raw: unknown): string | null;
  /**
   * Тело вебхука с несколькими событиями (WhatsApp, веха C5): отдельные события, каждое со своим идентификатором и
   * своей строкой приёма. События другого аккаунта (чужой номер на том же адресе) отбрасываются. Нет метода: тело это
   * одно событие.
   */
  split?(raw: unknown, account: ChannelAccount): unknown[];
  /** Подтверждение адреса вебхука по параметрам GET-запроса: ответное значение или null. */
  confirm?(params: URLSearchParams, account: ChannelAccount): Promise<string | null>;
  /** Общий вид события. Пустой список: событие канала, которое портал не обрабатывает. */
  parse(raw: unknown): InboundEvent[];
  /** Отправка. Вызывает фоновый процесс из очереди исходящих. */
  send(account: ChannelAccount, out: OutboundMessage): Promise<SendResult>;
  /** Файл входящего сообщения, не больше maxBytes. Больше предела или нет файла: null. */
  fetchFile(account: ChannelAccount, externalFileId: string, maxBytes: number): Promise<{ data: Uint8Array; mime: string | null } | null>;
  /** Снять ожидание с нажатой кнопки (ev.ackId). Сбой не мешает разбору. */
  ack?(account: ChannelAccount, ev: InboundEvent): Promise<void>;
  capabilities: ChannelCapabilities;
}
