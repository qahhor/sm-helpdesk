import 'server-only';
import { createHash, timingSafeEqual } from 'node:crypto';
import { getEnv } from '@/env';

// Клиент Telegram Bot API (задача 16, решение 0018; веха C1, план C1, решения 9 и 10). Без токена бот выключен:
// портал работает без него, раздел "Каналы связи" не показывается. Запросы: POST <TELEGRAM_API_URL>/bot<токен>/<метод>
// с телом JSON (документ формой), файлы: GET <TELEGRAM_API_URL>/file/bot<токен>/<путь>. Токен не попадает ни в журнал,
// ни в текст ошибок.

export type Choice = { text: string; data: string };
/** Кнопка клавиатуры меню: текст или кнопка "Поделиться номером" (Telegram пришлёт контакт отправителя). */
export type KeyboardButton = string | { text: string; requestContact: true };

export type SendOptions = {
  /** Кнопка-ссылка под сообщением. */
  linkButton?: { text: string; url: string };
  /** Кнопки выбора в одну строку: нажатие присылает боту data. */
  choices?: Choice[];
  /** Кнопки выбора по строкам (веха C1: влияние, обращения, ответ AI-помощника). Идут после choices. */
  choiceRows?: Choice[][];
  /** Клавиатура вместо обычной: строки кнопок. Без keyboardPersistent исчезает после нажатия. */
  keyboard?: KeyboardButton[][];
  /** Клавиатура меню остаётся под полем ввода (веха C1, решение 6). */
  keyboardPersistent?: boolean;
  /** Убрать клавиатуру меню (после "Поделиться номером"). */
  removeKeyboard?: boolean;
  /** Ответ на сообщение диалога: Telegram покажет цитату. Сообщения нет: уходит без цитаты. */
  replyTo?: number;
};

export type SentMessage = { messageId: number };
/**
 * Состояние вебхука у Telegram (getWebhookInfo; веха C7, поток Д). url пустой: вебхука нет (опрос hub telegram:poll).
 * pendingUpdateCount: события, которые Telegram ещё не доставил порталу. lastErrorDate: последняя неудачная доставка.
 */
export type WebhookInfo = { url: string; pendingUpdateCount: number; lastErrorDate: Date | null };
export type OutgoingFile = { name: string; mime: string; data: Uint8Array };
/**
 * Ответ getMe (веха CA, CH-55). id: идентификатор бота (для getChatMember). canReadAllGroupMessages: поле
 * can_read_all_group_messages Bot API, true значит режим приватности в группах выключен. Поля нет в ответе: нет и здесь.
 */
export type BotIdentity = { username: string; id?: number; canReadAllGroupMessages?: boolean };
/** Статус участника группы из getChatMember (веха CA, CH-55: бот не должен быть администратором группы). */
export type ChatMemberStatus = 'creator' | 'administrator' | 'member' | 'restricted' | 'left' | 'kicked';

export interface TelegramBot {
  readonly enabled: boolean;
  /**
   * Имя и сведения бота. Ответ запоминается (имя нужно для ссылок часто); fresh: спросить Telegram заново (подключение
   * бота и ежедневная проверка режима приватности, веха CA).
   */
  getMe(opts?: { fresh?: boolean }): Promise<BotIdentity>;
  /**
   * Статус участника userId в группе chatId (веха CA, CH-55: бот не должен быть администратором группы). Неизвестный
   * статус или сбой: TelegramError. Необязателен: бот без этого метода проверяется только по событиям участия.
   */
  getChatMember?(chatId: string, userId: number): Promise<{ status: ChatMemberStatus }>;
  sendMessage(chatId: string, text: string, opts?: SendOptions): Promise<SentMessage>;
  /** Файл документом (веха C1, решение 9). Подпись не длиннее 1024 знаков. */
  sendDocument(chatId: string, file: OutgoingFile, opts?: { caption?: string; replyTo?: number }): Promise<SentMessage>;
  /** Вебхук с секретом в заголовке. Без secret: секрет вебхука из настроек бота (TELEGRAM_WEBHOOK_SECRET). */
  setWebhook(url: string, secret?: string): Promise<void>;
  /**
   * Telegram примет этот адрес вебхука. Настоящий Telegram принимает только https: портал на этой машине (http) так
   * не подключить, обновления тогда забирает hub telegram:poll (проверка на тестовом боте, решение 0264).
   */
  acceptsWebhook(url: string): boolean;
  /**
   * Telegram примет кнопку-ссылку на этот адрес. Настоящий Telegram отклоняет ссылки на эту машину (localhost,
   * 127.0.0.1): тогда sendMessage кладёт ссылку текстом под сообщением (проверка на тестовом боте, решение 0265).
   */
  acceptsLinkButton(url: string): boolean;
  /** Ответ на нажатие кнопки: снимает ожидание на кнопке у человека. */
  answerCallback(callbackId: string): Promise<void>;
  /** Путь файла для скачивания и его размер. Telegram отдаёт ботам файлы не больше 20 МБ. */
  getFile(fileId: string): Promise<{ filePath: string | null; fileSize: number | null }>;
  /** Содержимое файла не больше maxBytes; больше предела: null. Сбой сети или ответ не 200: TelegramError. */
  downloadFile(filePath: string, maxBytes: number): Promise<Uint8Array | null>;
  /** Список команд меню бота на языке (без языка: для всех остальных); scope: личные диалоги или группы (веха C2). */
  setMyCommands(commands: { command: string; description: string }[], languageCode?: string, scope?: 'all_private_chats' | 'all_group_chats'): Promise<void>;
  /** Обновления без вебхука (только вне production, команда hub telegram:poll, решение 0262). */
  getUpdates(offset: number, timeoutSec: number): Promise<unknown[]>;
  deleteWebhook(): Promise<void>;
  /** Очередь недоставленных событий и последняя ошибка доставки вебхука (веха C7: сигнал дежурным). */
  getWebhookInfo(): Promise<WebhookInfo>;
  /** Заголовок x-telegram-bot-api-secret-token совпадает с секретом вебхука. Сравнение за постоянное время. */
  checkSecret(header: string | null): boolean;
}

/**
 * Ошибка Bot API без токена и без текста сообщения: метод, код ответа и время ожидания, которое Telegram просит при
 * "слишком часто" (429, parameters.retry_after).
 */
export class TelegramError extends Error {
  readonly status: number | null;
  readonly retryAfterSec: number | null;

  constructor(method: string, status: number | null, retryAfterSec: number | null = null) {
    super(status === null ? `Telegram не ответил на ${method}` : `Telegram ответил ${status} на ${method}`);
    this.name = 'TelegramError';
    this.status = status;
    this.retryAfterSec = retryAfterSec;
  }
}

const DEFAULT_TIMEOUT_MS = 5000;
const MEMBER_STATUSES: readonly ChatMemberStatus[] = ['creator', 'administrator', 'member', 'restricted', 'left', 'kicked'];
/** Скачивание файла и отправка документа дольше обычного запроса. */
const FILE_TIMEOUT_MS = 30_000;
const digest = (value: string) => createHash('sha256').update(value).digest();

function replyMarkup(opts: SendOptions): Record<string, unknown> | undefined {
  const rows: Record<string, string>[][] = [];
  if (opts.linkButton) rows.push([{ text: opts.linkButton.text, url: opts.linkButton.url }]);
  if (opts.choices?.length) rows.push(opts.choices.map((choice) => ({ text: choice.text, callback_data: choice.data })));
  for (const row of opts.choiceRows ?? []) if (row.length > 0) rows.push(row.map((choice) => ({ text: choice.text, callback_data: choice.data })));
  if (rows.length > 0) return { inline_keyboard: rows };
  if (opts.keyboard?.length) {
    const keyboard = opts.keyboard.map((row) => row.map((b) => (typeof b === 'string' ? { text: b } : { text: b.text, request_contact: true })));
    return opts.keyboardPersistent ? { keyboard, resize_keyboard: true, is_persistent: true } : { keyboard, resize_keyboard: true, one_time_keyboard: true };
  }
  if (opts.removeKeyboard) return { remove_keyboard: true };
  return undefined;
}

function withoutLink(opts: SendOptions): SendOptions {
  const copy = { ...opts };
  delete copy.linkButton;
  return copy;
}

const replyParameters = (replyTo: number | undefined) => (replyTo !== undefined ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {});

function retryAfterOf(parsed: { parameters?: unknown }): number | null {
  const value = (parsed.parameters as { retry_after?: unknown } | undefined)?.retry_after;
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.min(value, 3600) : null;
}

function messageIdOf(method: string, result: unknown): SentMessage {
  const id = (result as { message_id?: unknown } | null)?.message_id;
  if (typeof id !== 'number') throw new TelegramError(method, null);
  return { messageId: id };
}

type Config = { token?: string; secret?: string; apiUrl: string; fetch?: typeof fetch; timeoutMs?: number };

/** Адрес настоящего Bot API: только он требует https для вебхука. Ложный Bot API на этой машине принимает любой. */
const OFFICIAL_API = 'https://api.telegram.org';

/** Адрес на этой машине: настоящий Telegram не принимает на него кнопку-ссылку ("Wrong HTTP URL"). */
function isLocalUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host.endsWith('.localhost');
  } catch {
    return false;
  }
}

export function createTelegramBot(cfg: Config): TelegramBot {
  const token = cfg.token;
  const secret = cfg.secret;
  const doFetch = cfg.fetch ?? fetch;
  const timeoutMs = cfg.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let identity: BotIdentity | null = null;

  /** Запрос с пределом времени. Токен только в адресе запроса, в ошибку он не попадает. */
  async function withTimeout<T>(method: string, ms: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new TelegramError(method, null));
      }, ms);
    });
    try {
      return await Promise.race([run(controller.signal), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  async function call<T = unknown>(method: string, body: Record<string, unknown> | FormData, ms: number = timeoutMs): Promise<T> {
    if (!token) throw new TelegramError(method, null);
    return withTimeout(method, ms, async (signal) => {
      let response: Response;
      try {
        response = await doFetch(`${cfg.apiUrl}/bot${token}/${method}`, {
          method: 'POST',
          ...(body instanceof FormData ? { body } : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
          signal,
        });
      } catch {
        throw new TelegramError(method, null);
      }
      let parsed: { ok?: unknown; result?: unknown; parameters?: unknown };
      try {
        parsed = (await response.json()) as typeof parsed;
      } catch {
        throw new TelegramError(method, response.status);
      }
      if (!response.ok || parsed.ok !== true) throw new TelegramError(method, response.status, retryAfterOf(parsed));
      return parsed.result as T;
    });
  }

  async function readLimited(response: Response, maxBytes: number): Promise<Uint8Array | null> {
    if (!response.ok || !response.body) return null;
    const declared = Number(response.headers.get('content-length') ?? '0');
    if (declared > maxBytes) return null;
    // Чтение с пределом: заголовок длины может отсутствовать или врать.
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
    const out = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) {
      out.set(chunk, at);
      at += chunk.byteLength;
    }
    return out;
  }

  return {
    enabled: Boolean(token && secret),
    acceptsWebhook(url) {
      return cfg.apiUrl !== OFFICIAL_API || url.startsWith('https://');
    },
    acceptsLinkButton(url) {
      return cfg.apiUrl !== OFFICIAL_API || !isLocalUrl(url);
    },
    async getMe(opts = {}) {
      if (identity === null || opts.fresh) {
        const me = await call<{ username?: unknown; id?: unknown; can_read_all_group_messages?: unknown }>('getMe', {});
        if (typeof me?.username !== 'string') throw new TelegramError('getMe', null);
        identity = {
          username: me.username,
          ...(typeof me.id === 'number' ? { id: me.id } : {}),
          ...(typeof me.can_read_all_group_messages === 'boolean' ? { canReadAllGroupMessages: me.can_read_all_group_messages } : {}),
        };
      }
      return { ...identity };
    },
    async getChatMember(chatId, userId) {
      const member = await call<{ status?: unknown }>('getChatMember', { chat_id: chatId, user_id: userId });
      const status = member?.status;
      if (typeof status !== 'string' || !(MEMBER_STATUSES as readonly string[]).includes(status)) throw new TelegramError('getChatMember', null);
      return { status: status as ChatMemberStatus };
    },
    async sendMessage(chatId, text, opts = {}) {
      // Ссылка на эту машину кнопкой не уходит (Telegram ответил бы 400): текстом под сообщением, остальное как есть.
      const asText = opts.linkButton && cfg.apiUrl === OFFICIAL_API && isLocalUrl(opts.linkButton.url) ? opts.linkButton : null;
      const markup = replyMarkup(asText ? withoutLink(opts) : opts);
      const result = await call('sendMessage', {
        chat_id: chatId,
        text: asText ? `${text}\n\n${asText.text}: ${asText.url}` : text,
        // Предпросмотр ссылок не нужен: ссылки в сообщениях бота служебные.
        link_preview_options: { is_disabled: true },
        ...replyParameters(opts.replyTo),
        ...(markup ? { reply_markup: markup } : {}),
      });
      return messageIdOf('sendMessage', result);
    },
    async sendDocument(chatId, file, opts = {}) {
      const form = new FormData();
      form.set('chat_id', chatId);
      if (opts.caption) form.set('caption', Array.from(opts.caption).slice(0, 1024).join(''));
      if (opts.replyTo !== undefined) form.set('reply_parameters', JSON.stringify({ message_id: opts.replyTo, allow_sending_without_reply: true }));
      form.set('document', new File([new Uint8Array(file.data)], file.name, { type: file.mime }));
      return messageIdOf('sendDocument', await call('sendDocument', form, FILE_TIMEOUT_MS));
    },
    async setWebhook(url, webhookSecret) {
      // my_chat_member: бота добавили в группу или удалили из неё (веха C2).
      await call('setWebhook', { url, secret_token: webhookSecret ?? secret, allowed_updates: ['message', 'callback_query', 'my_chat_member'] });
    },
    async answerCallback(callbackId) {
      await call('answerCallbackQuery', { callback_query_id: callbackId });
    },
    async getFile(fileId) {
      const result = await call<{ file_path?: unknown; file_size?: unknown }>('getFile', { file_id: fileId });
      return {
        filePath: typeof result?.file_path === 'string' ? result.file_path : null,
        fileSize: typeof result?.file_size === 'number' ? result.file_size : null,
      };
    },
    async downloadFile(filePath, maxBytes) {
      if (!token || !/^[A-Za-z0-9_./-]{1,300}$/.test(filePath) || filePath.includes('..')) return null;
      return withTimeout('file', FILE_TIMEOUT_MS, async (signal) => {
        let response: Response;
        try {
          response = await doFetch(`${cfg.apiUrl}/file/bot${token}/${filePath}`, { signal });
        } catch {
          throw new TelegramError('file', null);
        }
        if (!response.ok || !response.body) throw new TelegramError('file', response.status);
        return readLimited(response, maxBytes);
      });
    },
    async setMyCommands(commands, languageCode, scope) {
      await call('setMyCommands', { commands, ...(languageCode ? { language_code: languageCode } : {}), ...(scope ? { scope: { type: scope } } : {}) });
    },
    async getUpdates(offset, timeoutSec) {
      const result = await call<unknown[]>('getUpdates', { offset, timeout: timeoutSec, allowed_updates: ['message', 'callback_query', 'my_chat_member'] }, (timeoutSec + 10) * 1000);
      return Array.isArray(result) ? result : [];
    },
    async deleteWebhook() {
      await call('deleteWebhook', {});
    },
    async getWebhookInfo() {
      const result = await call<{ url?: unknown; pending_update_count?: unknown; last_error_date?: unknown }>('getWebhookInfo', {});
      const pending = result?.pending_update_count;
      const errorAt = result?.last_error_date;
      return {
        url: typeof result?.url === 'string' ? result.url : '',
        pendingUpdateCount: typeof pending === 'number' && Number.isFinite(pending) && pending >= 0 ? Math.floor(pending) : 0,
        // Время Bot API в секундах Unix.
        lastErrorDate: typeof errorAt === 'number' && Number.isFinite(errorAt) && errorAt > 0 ? new Date(errorAt * 1000) : null,
      };
    },
    checkSecret(header) {
      if (!secret || !header) return false;
      return timingSafeEqual(digest(header), digest(secret));
    },
  };
}

type MemorySent = { chatId: string; text: string; messageId: number } & SendOptions;

/** Бот в памяти для тестов: запоминает отправленное, может отказать один раз. */
export class MemoryTelegramBot implements TelegramBot {
  /** Секрет вебхука бота в памяти. */
  static readonly SECRET = 'memory-bot-webhook-secret-0123456789';
  readonly enabled = true;
  /** Секрет вебхука и имя этого бота: второй бот портала в тестах (план EXT1-2) со своими. */
  readonly secret: string;
  readonly username: string;
  constructor(opts: { secret?: string; username?: string } = {}) {
    this.secret = opts.secret ?? MemoryTelegramBot.SECRET;
    this.username = opts.username ?? 'hub_test_bot';
  }
  readonly sent: MemorySent[] = [];
  readonly documents: { chatId: string; name: string; mime: string; size: number; caption?: string; messageId: number }[] = [];
  readonly answered: string[] = [];
  readonly webhooks: { url: string; secret: string }[] = [];
  readonly commands: { languageCode: string | null; scope: string | null; commands: { command: string; description: string }[] }[] = [];
  /** Файлы для getFile и downloadFile: идентификатор файла Telegram, путь и содержимое. */
  readonly files = new Map<string, { path: string; data: Uint8Array }>();
  /** Код ответа следующей неудачной отправки; null: Telegram не ответил. undefined: отправка удаётся. */
  private failStatus: number | null | undefined = undefined;
  private failRetryAfter: number | null = null;
  private nextId = 1000;
  /** Вести себя как настоящий Telegram с порталом на http: вебхук не принимается (проверка на тестовом боте). */
  refuseHttpWebhook = false;

  acceptsWebhook(url: string): boolean {
    return !this.refuseHttpWebhook || url.startsWith('https://');
  }

  acceptsLinkButton(): boolean {
    return true;
  }

  /** Режим приватности бота в группах выключен (веха CA, CH-55); getMeError: Telegram не ответил на getMe. */
  canReadAllGroupMessages = false;
  getMeError: TelegramError | null = null;
  /** Статус бота по группам для getChatMember (по умолчанию участник); chatMemberError: Telegram не ответил. */
  readonly chatMembers = new Map<string, ChatMemberStatus>();
  chatMemberError: TelegramError | null = null;
  static readonly BOT_ID = 4242;

  async getMe() {
    if (this.getMeError) throw this.getMeError;
    return { username: this.username, id: MemoryTelegramBot.BOT_ID, canReadAllGroupMessages: this.canReadAllGroupMessages };
  }

  async getChatMember(chatId: string) {
    if (this.chatMemberError) throw this.chatMemberError;
    return { status: this.chatMembers.get(chatId) ?? ('member' as const) };
  }

  private failIfAsked(method: string): void {
    if (this.failStatus === undefined) return;
    const status = this.failStatus;
    const retry = this.failRetryAfter;
    this.failStatus = undefined;
    this.failRetryAfter = null;
    throw new TelegramError(method, status, retry);
  }

  async sendMessage(chatId: string, text: string, opts: SendOptions = {}) {
    this.failIfAsked('sendMessage');
    const messageId = this.nextId++;
    this.sent.push({ chatId, text, messageId, ...opts });
    return { messageId };
  }

  async sendDocument(chatId: string, file: OutgoingFile, opts: { caption?: string; replyTo?: number } = {}) {
    this.failIfAsked('sendDocument');
    const messageId = this.nextId++;
    this.documents.push({ chatId, name: file.name, mime: file.mime, size: file.data.byteLength, messageId, ...(opts.caption ? { caption: opts.caption } : {}) });
    return { messageId };
  }

  async setWebhook(url: string, secret?: string) {
    this.webhooks.push({ url, secret: secret ?? this.secret });
  }

  async answerCallback(callbackId: string) {
    this.answered.push(callbackId);
  }

  async getFile(fileId: string) {
    const file = this.files.get(fileId);
    if (!file) throw new TelegramError('getFile', 400);
    return { filePath: file.path, fileSize: file.data.byteLength };
  }

  async downloadFile(filePath: string, maxBytes: number) {
    const file = [...this.files.values()].find((f) => f.path === filePath);
    return file && file.data.byteLength <= maxBytes ? file.data : null;
  }

  async setMyCommands(commands: { command: string; description: string }[], languageCode?: string, scope?: string) {
    this.commands.push({ languageCode: languageCode ?? null, scope: scope ?? null, commands });
  }

  async getUpdates() {
    return [];
  }

  async deleteWebhook() {}

  /** Состояние вебхука для getWebhookInfo; webhookInfoError: Telegram не ответил. */
  webhookInfo: WebhookInfo = { url: '', pendingUpdateCount: 0, lastErrorDate: null };
  webhookInfoError: TelegramError | null = null;

  async getWebhookInfo() {
    if (this.webhookInfoError) throw this.webhookInfoError;
    return { ...this.webhookInfo };
  }

  checkSecret(header: string | null) {
    return header !== null && header.length === this.secret.length && timingSafeEqual(digest(header), digest(this.secret));
  }

  /** Следующая отправка упадёт: проверка повторной доставки события. retryAfter: время ожидания для 429. */
  failNext(status: number | null = 502, retryAfter: number | null = null) {
    this.failStatus = status;
    this.failRetryAfter = retryAfter;
  }
}

const shared = globalThis as typeof globalThis & { __hubTelegramBot?: TelegramBot; __hubTestTelegramBot?: TelegramBot | null };

/** Бот процесса по настройкам окружения. */
export function getTelegramBot(): TelegramBot {
  if (shared.__hubTestTelegramBot) return shared.__hubTestTelegramBot;
  if (!shared.__hubTelegramBot) {
    const env = getEnv();
    shared.__hubTelegramBot = createTelegramBot({
      token: env.TELEGRAM_BOT_TOKEN,
      secret: env.TELEGRAM_WEBHOOK_SECRET,
      apiUrl: env.TELEGRAM_API_URL,
    });
  }
  return shared.__hubTelegramBot;
}

/** Подменяет бота в тестах. null возвращает бота по настройкам. */
export function setTelegramBotForTests(bot: TelegramBot | null): void {
  shared.__hubTestTelegramBot = bot;
}
