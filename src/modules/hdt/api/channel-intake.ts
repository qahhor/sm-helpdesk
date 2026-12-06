import 'server-only';
import * as z from 'zod';
import type { ClientActor, SystemActor } from '@/db/with-actor';
import { ALLOWED_FILES, MAX_FILES_PER_MESSAGE, TICKET_SOURCES } from '../pref';
import { fileTypeOf, maxBytesFor } from '../util';
import {
  appendChannelMessage as appendTx,
  type ChannelIntakeHooks,
  type ChannelReply,
  type ChannelSenderKind,
  type ChannelTicketBrief,
  messageForChannel as messageTx,
  newChannelTicket as newTx,
  type NewChannelTicket,
  ownTicketBriefs as ownTx,
  ticketBriefs as briefsTx,
} from '../core/channel-intake';
import type { IntakeFile } from '../core/intake-files';

// Модуль hdt, слой api: сообщения из каналов связи (веха C0). Узкий файл для модуля каналов hdh в фоновом процессе.
// Входные данные проверяются схемой: модуль каналов передаёт уже опознанного отправителя и разобранный текст.

export type { ChannelIntakeHooks, ChannelSenderKind, ChannelTicketBrief, IntakeFile };

const uuid = z.uuid();
const body = z.string().min(1).max(20_000);
const source = z.enum(TICKET_SOURCES);
const file = z.object({ fileName: z.string().min(1).max(255), mime: z.string().min(1).max(200), data: z.instanceof(Uint8Array) });
const files = z.array(file).max(MAX_FILES_PER_MESSAGE);

const newInput = z.object({
  orgId: uuid,
  authorId: uuid,
  sender: z.enum(['linked', 'phone_match', 'guest']),
  locale: z.enum(['ru', 'uz', 'en']),
  title: z.string().trim().min(1).max(200),
  body,
  source,
  files,
});
const replyInput = z.object({ ticketId: uuid, orgId: uuid, authorId: uuid, body, source, files });

export async function newChannelTicket(actor: SystemActor, input: NewChannelTicket, hooks: ChannelIntakeHooks): Promise<{ ticketId: string; number: number } | null> {
  return newTx(actor, newInput.parse(input), hooks);
}

export async function appendChannelMessage(actor: SystemActor, input: ChannelReply, hooks: ChannelIntakeHooks): Promise<{ messageId: string } | null> {
  return appendTx(actor, replyInput.parse(input), hooks);
}

export async function messageForChannel(actor: SystemActor, messageId: string, ticketId: string): Promise<{ body: string; number: number; orgId: string; files: number } | null> {
  return messageTx(actor, uuid.parse(messageId), uuid.parse(ticketId));
}

export async function ticketBriefs(actor: SystemActor, ticketIds: string[]): Promise<ChannelTicketBrief[]> {
  return briefsTx(actor, z.array(uuid).max(200).parse(ticketIds));
}

export async function ownTicketBriefs(client: ClientActor, opts: { number?: number; limit: number }): Promise<ChannelTicketBrief[]> {
  const parsed = z.object({ number: z.number().int().min(1).max(999_999_999).optional(), limit: z.number().int().min(1).max(20) }).parse(opts);
  return ownTx(client, { limit: parsed.limit, ...(parsed.number !== undefined ? { number: parsed.number } : {}) });
}

const EXTENSION_OF: Readonly<Record<string, string>> = Object.fromEntries(Object.entries(ALLOWED_FILES).map(([ext, mime]) => [mime, ext]).reverse());
const FILE_NAME_FORBIDDEN = /[\p{Cc}\u2028\u2029/\\]|(?![\u200C\u200D])\p{Cf}/gu;

/**
 * Имя и тип файла из канала по правилам вложений портала (FR-TK-13): допустимое расширение, тип сверен с заявленным,
 * без пути и невидимых знаков. Нет имени: расширение по типу. Недопустимый тип: null, файл не принимается.
 */
export function channelFileType(name: string | undefined, declared: string | undefined, index: number): { fileName: string; mime: string; maxBytes: number } | null {
  const cleaned = (name ?? '').replace(FILE_NAME_FORBIDDEN, '').trim().slice(0, 255);
  const declaredType = (declared ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  const ext = EXTENSION_OF[declaredType];
  const fileName = cleaned && fileTypeOf(cleaned, declaredType) ? cleaned : ext ? `${cleaned.replace(/\.[^.]*$/, '').slice(0, 200) || `file-${index + 1}`}.${ext}` : null;
  const mime = fileName ? fileTypeOf(fileName, declaredType) : null;
  return fileName && mime ? { fileName, mime, maxBytes: maxBytesFor(mime) } : null;
}

export const CHANNEL_FILES_MAX = MAX_FILES_PER_MESSAGE;
