import 'server-only';
import * as z from 'zod';
import { logEvent } from '@/lib/log';
import { type KeyboardButton, type SendOptions, TelegramError } from '@/modules/hdn/api';
import { telegramBotFor } from '../core/telegram-bots';
import type { ChannelAccount, ChannelAdapter, InboundEvent, OutboundMessage, SendResult } from '../adapter';

// Модуль hdh: адаптер Telegram (веха C1, план C1, решения 1, 9, 10; ТЗ 19.7 "технические правила"). Клиентский бот
// один на портал: токен TELEGRAM_BOT_TOKEN и секрет вебхука TELEGRAM_WEBHOOK_SECRET из окружения, клиент Bot API
// общий с уведомлениями (hdn/telegram.ts). Адаптер только приводит обновление к общему виду и отправляет сообщение;
// выбор обращения, права, сроки и ответы AI живут в общем коде (CH-10). Названия полей сверены с Bot API 9.x.

/** Telegram отдаёт ботам файлы не больше 20 МБ, принимает документы до 50 МБ. */
const DOWNLOAD_MAX_MB = 20;
const UPLOAD_MAX_MB = 50;
/** Общий предел отправки бота на процесс: Telegram допускает около 30 сообщений в секунду (решение 10). */
const SEND_PER_SECOND = 25;

const user = z.object({
  id: z.number().int(),
  is_bot: z.boolean(),
  first_name: z.string().max(256),
  last_name: z.string().max(256).optional(),
  username: z.string().max(64).optional(),
  language_code: z.string().max(16).optional(),
});
type TgUser = z.infer<typeof user>;
const chat = z.object({ id: z.number().int(), type: z.string().max(32), title: z.string().max(256).optional() });
const fileId = z.string().min(1).max(200);
const size = z.number().int().nonnegative().optional();
const fileName = z.string().max(255).optional();
const mime = z.string().max(100).optional();

const entity = z.object({ type: z.string().max(32), offset: z.number().int().nonnegative(), length: z.number().int().nonnegative() });
const fileFields = {
  photo: z.array(z.object({ file_id: fileId, file_size: size, width: z.number().int(), height: z.number().int() })).max(20).optional(),
  document: z.object({ file_id: fileId, file_name: fileName, mime_type: mime, file_size: size }).optional(),
  voice: z.object({ file_id: fileId, mime_type: mime, file_size: size }).optional(),
  audio: z.object({ file_id: fileId, file_name: fileName, mime_type: mime, file_size: size }).optional(),
  video: z.object({ file_id: fileId, file_name: fileName, mime_type: mime, file_size: size }).optional(),
};
/** Сообщение, на которое ответили: автор, текст и файл (веха C2, /ticket в ответ на сообщение). */
const replied = z.object({
  message_id: z.number().int(),
  from: user.optional(),
  text: z.string().max(4096).optional(),
  caption: z.string().max(4096).optional(),
  ...fileFields,
});

const message = z.object({
  message_id: z.number().int(),
  from: user.optional(),
  chat,
  date: z.number().int().nonnegative(),
  // Больше 100 элементов разметки (ссылки, хештеги): лишние отбрасываются, сообщение не теряется (проверка C2).
  entities: z.array(entity).optional().transform((a) => a?.slice(0, 100)),
  caption_entities: z.array(entity).optional().transform((a) => a?.slice(0, 100)),
  migrate_to_chat_id: z.number().int().optional(),
  text: z.string().max(4096).optional(),
  // Подписчики Telegram Premium присылают подписи длиннее 1024 знаков (проверка C1, В2).
  caption: z.string().max(4096).optional(),
  reply_to_message: replied.optional(),
  contact: z.object({ phone_number: z.string().max(32), user_id: z.number().int().optional() }).optional(),
  ...fileFields,
  forward_origin: z
    .object({
      type: z.string().max(32),
      sender_user: user.optional(),
      sender_user_name: z.string().max(256).optional(),
      chat: chat.optional(),
    })
    .optional(),
});

export const telegramChannelUpdate = z.object({
  update_id: z.number().int().nonnegative(),
  message: message.optional(),
  // Бота добавили в группу, удалили или изменили его права (веха C2).
  my_chat_member: z
    .object({ chat, from: user, date: z.number().int().nonnegative(), new_chat_member: z.object({ status: z.string().max(32), user }) })
    .optional(),
  callback_query: z
    .object({
      id: z.string().min(1).max(64),
      from: user,
      data: z.string().max(64).optional(),
      message: z.object({ message_id: z.number().int(), chat }).optional(),
    })
    .optional(),
});
export type TelegramChannelUpdate = z.infer<typeof telegramChannelUpdate>;

/** Номер обновления отдельной схемой: обновление, которое портал не разбирает, всё равно записывается один раз и не теряется. */
const updateId = z.object({ update_id: z.number().int().nonnegative() });

const cut = (text: string, max: number) => Array.from(text).slice(0, max).join('');

/** Имя для сотрудника: @имя, иначе имя и фамилия. Обрезка по знакам, а не по половинкам суррогатной пары. */
export function telegramDisplayName(u: Pick<TgUser, 'first_name' | 'last_name' | 'username'>): string {
  return cut(u.username ? `@${u.username}` : [u.first_name, u.last_name].filter(Boolean).join(' '), 100);
}

/** Номер в виде +цифры (hdu_contact_identities_c7). Не похож на номер: null. */
export function normalizePhone(raw: string): string | null {
  const digits = raw.replace(/\D/gu, '');
  return digits.length >= 5 && digits.length <= 20 ? `+${digits}` : null;
}

function senderOf(u: TgUser): InboundEvent['sender'] {
  return { externalId: String(u.id), displayName: telegramDisplayName(u), ...(u.language_code ? { languageCode: u.language_code } : {}) };
}

type Msg = z.infer<typeof message>;

function fileOf(m: Pick<Msg, 'message_id' | 'photo' | 'voice' | 'document' | 'audio' | 'video'>): { file: NonNullable<InboundEvent['file']>; voice: boolean } | null {
  const largest = m.photo?.at(-1);
  if (largest) return { file: { externalFileId: largest.file_id, name: `photo-${m.message_id}.jpg`, mime: 'image/jpeg', ...(largest.file_size !== undefined ? { size: largest.file_size } : {}) }, voice: false };
  if (m.voice) return { file: { externalFileId: m.voice.file_id, name: `voice-${m.message_id}.ogg`, mime: 'audio/ogg', ...(m.voice.file_size !== undefined ? { size: m.voice.file_size } : {}) }, voice: true };
  const other = m.document ?? m.audio ?? m.video;
  if (!other) return null;
  return {
    file: {
      externalFileId: other.file_id,
      ...(other.file_name ? { name: other.file_name } : {}),
      ...(other.mime_type ? { mime: other.mime_type } : {}),
      ...(other.file_size !== undefined ? { size: other.file_size } : {}),
    },
    voice: false,
  };
}

function forwardedOf(m: Msg): InboundEvent['forwarded'] | undefined {
  const origin = m.forward_origin;
  if (!origin) return undefined;
  if (origin.sender_user) return { externalUserId: String(origin.sender_user.id), name: telegramDisplayName(origin.sender_user) };
  if (origin.sender_user_name) return { name: cut(origin.sender_user_name, 100) };
  if (origin.chat?.title) return { name: cut(origin.chat.title, 100) };
  return {};
}

/** Команда: "/имя" или "/имя@бот", затем аргумент. Имя бота отбрасывается. */
function commandOf(text: string): { name: string; arg?: string } | null {
  const match = /^\/([A-Za-z0-9_]{1,32})(?:@[A-Za-z0-9_]{1,64})?(?:\s+([\s\S]*))?$/u.exec(text.trim());
  if (!match) return null;
  const arg = match[2]?.trim();
  return { name: (match[1] as string).toLowerCase(), ...(arg ? { arg: cut(arg, 100) } : {}) };
}

/** Упомянутые имена из разметки сообщения: "@имя" без знака, в нижнем регистре. */
function mentionsOf(text: string | undefined, entities: z.infer<typeof entity>[] | undefined): string[] {
  if (!text || !entities) return [];
  return entities
    .filter((e) => e.type === 'mention')
    .map((e) => text.slice(e.offset, e.offset + e.length).replace(/^@/, '').toLowerCase())
    .filter((name) => /^[a-z0-9_]{3,64}$/.test(name));
}

/** Обновление Telegram в общем виде. Сообщение бота, канала и всё, что портал не принимает: пустой список. */
export function parseTelegramUpdate(raw: unknown): InboundEvent[] {
  const parsed = telegramChannelUpdate.safeParse(raw);
  if (!parsed.success) return [];
  const update = parsed.data;
  const eventId = String(update.update_id);
  const member = update.my_chat_member;
  if (member) {
    // Личный диалог: блокировка бота приходит отказом 403 при отправке (C0), здесь не разбирается.
    if (member.chat.type === 'private') return [];
    return [
      {
        externalEventId: eventId,
        threadExternalId: String(member.chat.id),
        threadKind: 'group',
        sender: senderOf(member.from),
        kind: 'membership',
        membership: { status: member.new_chat_member.status },
        ...(member.chat.title ? { chatTitle: cut(member.chat.title, 100) } : {}),
        occurredAt: new Date(member.date * 1000),
      },
    ];
  }
  const cb = update.callback_query;
  if (cb) {
    if (cb.from.is_bot) return [];
    const c = cb.message?.chat ?? { id: cb.from.id, type: 'private' };
    return [
      {
        externalEventId: eventId,
        externalMessageId: `cb-${cb.id}`.slice(0, 100),
        threadExternalId: String(c.id),
        threadKind: c.type === 'private' ? 'private' : 'group',
        sender: senderOf(cb.from),
        kind: 'button',
        button: { data: cb.data ?? '' },
        ackId: cb.id,
        // Время нажатия Telegram не передаёт; сообщение под кнопкой может быть старым. Повтор отбрасывает update_id.
        occurredAt: new Date(),
      },
    ];
  }
  const m = update.message;
  if (!m?.from || m.from.is_bot) return [];
  const r = m.reply_to_message;
  const rFile = r ? fileOf(r) : null;
  const rText = r?.text ?? r?.caption;
  const base = {
    externalEventId: eventId,
    externalMessageId: String(m.message_id),
    threadExternalId: String(m.chat.id),
    threadKind: m.chat.type === 'private' ? ('private' as const) : ('group' as const),
    sender: senderOf(m.from),
    occurredAt: new Date(m.date * 1000),
    ...(m.chat.title ? { chatTitle: cut(m.chat.title, 100) } : {}),
    ...(r ? { replyToExternalId: String(r.message_id) } : {}),
    ...(r?.from
      ? {
          replied: {
            externalMessageId: String(r.message_id),
            sender: { externalId: String(r.from.id), displayName: telegramDisplayName(r.from), isBot: r.from.is_bot },
            ...(rText !== undefined ? { text: rText } : {}),
            ...(rFile ? { file: rFile.file } : {}),
          },
        }
      : {}),
  };
  if (m.migrate_to_chat_id !== undefined) return [{ ...base, kind: 'migrate', migrateTo: String(m.migrate_to_chat_id) }];
  const forwarded = forwardedOf(m);
  if (m.contact) {
    // Свой номер: контакт с user_id отправителя (Telegram подтвердил номер). Чужой контакт номера не даёт (C-T4).
    const own = m.contact.user_id === m.from.id ? normalizePhone(m.contact.phone_number) : null;
    return [{ ...base, kind: 'contact', sender: { ...base.sender, ...(own ? { phone: own } : {}) } }];
  }
  const text = m.text ?? m.caption;
  const mentions = m.text ? mentionsOf(m.text, m.entities) : mentionsOf(m.caption, m.caption_entities);
  const command = !forwarded && m.text ? commandOf(m.text) : null;
  if (command) return [{ ...base, kind: 'command', command, ...(mentions.length > 0 ? { mentions } : {}) }];
  const file = fileOf(m);
  return [
    {
      ...base,
      kind: file ? (file.voice ? 'voice' : 'file') : 'text',
      ...(text !== undefined ? { text } : {}),
      ...(file ? { file: file.file } : {}),
      ...(forwarded ? { forwarded } : {}),
      ...(mentions.length > 0 ? { mentions } : {}),
    },
  ];
}

// Общий предел отправки бота в процессе: окно в секунду.
const pace = { windowStart: 0, count: 0 };
async function paceSend(): Promise<void> {
  for (;;) {
    const now = Date.now();
    if (now - pace.windowStart >= 1000) {
      pace.windowStart = now;
      pace.count = 0;
    }
    if (pace.count < SEND_PER_SECOND) {
      pace.count += 1;
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, pace.windowStart + 1000 - now));
  }
}

/** Предел текста сообщения Telegram: 4096 единиц UTF-16 (так длину считает Bot API). */
const TEXT_MAX = 4096;

/**
 * Текст частями не длиннее предела, вместе равными исходному тексту: по последнему переводу строки в пределах части,
 * если его нет, по последнему пробелу, иначе жёстко, но не посередине суррогатной пары. Часть из одних пробельных
 * знаков не отправляется: Telegram отклоняет пустое сообщение.
 */
export function splitTelegramText(text: string, max: number = TEXT_MAX): string[] {
  const parts: string[] = [];
  let rest = text;
  while (rest.length > max) {
    const window = rest.slice(0, max);
    let at = window.lastIndexOf('\n') + 1;
    if (at === 0) at = window.lastIndexOf(' ') + 1;
    if (at === 0) {
      const code = rest.charCodeAt(max - 1);
      at = code >= 0xd800 && code <= 0xdbff ? max - 1 : max;
    }
    parts.push(rest.slice(0, at));
    rest = rest.slice(at);
  }
  parts.push(rest);
  const filled = parts.filter((part) => part.trim() !== '');
  return filled.length > 0 ? filled : [cut(text, max)];
}

// Сколько частей длинного ответа уже ушло, по ключу отправки (строка очереди): повтор не шлёт их заново. Только в
// памяти процесса: после перезапуска или у другого процесса очереди ответ уйдёт с начала.
const PROGRESS_MAX = 500;
const progress = new Map<string, { text: string; done: number }>();
function remember(key: string, value: { text: string; done: number }): void {
  progress.delete(key);
  progress.set(key, value);
  if (progress.size > PROGRESS_MAX) progress.delete(progress.keys().next().value as string);
}

function sendOptions(out: OutboundMessage): SendOptions {
  const replyTo = out.replyToExternalId && /^[0-9]{1,15}$/.test(out.replyToExternalId) ? Number(out.replyToExternalId) : undefined;
  const keyboard: KeyboardButton[][] | undefined =
    out.keyboard && out.keyboard !== 'remove' ? out.keyboard.rows.map((row) => row.map((b) => (b.requestContact ? { text: b.text, requestContact: true as const } : b.text))) : undefined;
  return {
    ...(out.link ? { linkButton: out.link } : {}),
    ...(out.buttons?.length ? { choiceRows: buttonRows(out.buttons) } : {}),
    ...(keyboard ? { keyboard, keyboardPersistent: true } : {}),
    ...(out.keyboard === 'remove' ? { removeKeyboard: true } : {}),
    ...(replyTo !== undefined ? { replyTo } : {}),
  };
}

function resultOf(error: unknown): SendResult {
  if (error instanceof TelegramError) {
    if (error.status === 429) return { kind: 'retry', retryAfterMs: Math.max(1, error.retryAfterSec ?? 1) * 1000 };
    // 403: человек заблокировал бота; бот не может писать первым, пока он снова не откроет диалог (19.7).
    if (error.status === 403) return { kind: 'blocked', reason: 'bot_blocked' };
    return { kind: 'error', reason: error.message };
  }
  return { kind: 'error', reason: error instanceof Error ? error.name : 'error' };
}

export const telegramAdapter: ChannelAdapter = {
  kind: 'telegram_bot',
  capabilities: { buttons: true, readReceipts: false, maxFileMb: DOWNLOAD_MAX_MB, sendFileMb: UPLOAD_MAX_MB, keyboard: true },
  // Секрет вебхука в заголовке x-telegram-bot-api-secret-token, сравнение за постоянное время (19.7, C-T1). У каждого
  // бота свой секрет (решение 0340): событие одного бота с секретом другого не принимается.
  async verifyWebhook(req: Request, account: ChannelAccount): Promise<boolean> {
    const bot = await telegramBotFor(account);
    return bot.enabled && bot.checkSecret(req.headers.get('x-telegram-bot-api-secret-token'));
  },
  eventId(raw: unknown): string | null {
    const parsed = updateId.safeParse(raw);
    return parsed.success ? String(parsed.data.update_id) : null;
  },
  parse: parseTelegramUpdate,
  async send(account: ChannelAccount, out: OutboundMessage): Promise<SendResult> {
    const bot = await telegramBotFor(account);
    if (!bot.enabled) return { kind: 'error', reason: 'telegram_off' };
    // Ответ сотрудника бывает до 20 000 знаков, сообщение Telegram до 4096: текст уходит частями по порядку.
    // Цитата (replyTo) только у первой части, кнопки, ссылка и клавиатура у последней: они остаются внизу ответа.
    const parts = splitTelegramText(out.text);
    const { replyTo, ...markup } = sendOptions(out);
    // Повтор после сбоя (429, сеть) на части N продолжает с неё, а не шлёт ответ с начала.
    const resume = progress.get(out.idempotencyKey);
    let done = resume && resume.text === out.text ? resume.done : 0;
    try {
      let sent = { messageId: 0 };
      for (let i = done; i < parts.length; i++) {
        await paceSend();
        const last = i === parts.length - 1;
        sent = await bot.sendMessage(out.threadExternalId, parts[i] as string, { ...(i === 0 && replyTo !== undefined ? { replyTo } : {}), ...(last ? markup : {}) });
        done = i + 1;
        if (!last) remember(out.idempotencyKey, { text: out.text, done });
      }
      progress.delete(out.idempotencyKey);
      // Текст ушёл: сбой файла не повторяет весь ответ (иначе клиент получил бы текст дважды, проверка C1, В3).
      // Файлы ответа остаются в портале, ссылка на обращение есть под текстом.
      try {
        for (const file of out.files ?? []) {
          await paceSend();
          await bot.sendDocument(out.threadExternalId, file, { replyTo: sent.messageId });
        }
      } catch (error) {
        logEvent('warn', 'channel.file_not_sent', { error: error instanceof TelegramError ? error.status : 'error' });
      }
      // Внешний id последней части: под ней кнопки, на неё клиент отвечает чаще всего (связь ответа с обращением).
      return { kind: 'sent', externalMessageId: String(sent.messageId) };
    } catch (error) {
      return resultOf(error);
    }
  },
  // Больше предела или Telegram не отдаёт файл (400: файл больше 20 МБ): null. Временный сбой (сеть, 5xx, 429)
  // бросает ошибку: задача разбора повторится, файл не теряется под видом "слишком большого" (проверка C1, В4).
  async fetchFile(account: ChannelAccount, externalFileId: string, maxBytes: number) {
    const bot = await telegramBotFor(account);
    let info: { filePath: string | null; fileSize: number | null };
    try {
      info = await bot.getFile(externalFileId);
    } catch (error) {
      if (error instanceof TelegramError && error.status === 400) return null;
      throw error;
    }
    if (!info.filePath || (info.fileSize !== null && info.fileSize > maxBytes)) return null;
    const data = await bot.downloadFile(info.filePath, maxBytes);
    return data ? { data, mime: null } : null;
  },
  async ack(account: ChannelAccount, ev: InboundEvent): Promise<void> {
    if (!ev.ackId) return;
    await (await telegramBotFor(account))
      .answerCallback(ev.ackId)
      .catch(() => {});
  },
};

/** Кнопки по строкам: подряд идущие кнопки с одним номером строки рядом, без номера каждая своей строкой. */
function buttonRows(buttons: readonly { text: string; data: string; row?: number }[]): { text: string; data: string }[][] {
  const rows: { text: string; data: string }[][] = [];
  let last: number | undefined;
  for (const b of buttons) {
    const button = { text: b.text, data: b.data };
    if (b.row !== undefined && b.row === last && rows.length > 0) rows[rows.length - 1]!.push(button);
    else rows.push([button]);
    last = b.row;
  }
  return rows;
}
