import 'server-only';
import { and, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { type ClientActor, type SystemActor, withActor } from '@/db/with-actor';
import { enqueue, getStorage, recordTicketSignature, wakeAutomation } from '@/modules/hdc/api';
import { wakeOutbox } from '@/modules/hdn/api/outbox';
import { SERVICE_ORG_ID } from '@/modules/hdu/api/guests';
import type { Impact, Queue, TicketSource, TicketStatus, Visibility } from '../pref';
import { attachments, ticketMessages, tickets } from '../schema';
import { assistantOnClientReply, startAssistant } from '../api/ai';
import { thanksOnClientReply } from '../api/ai-messages';
import { clientReplyTx } from './client-reply';
import { attachStagedTx, type IntakeFile, stageFiles } from './intake-files';
import { withActorForAuthor } from './notice-identity';
import { setModeTx } from './mode';
import { createEmailTicketTx } from './tickets';

// Модуль hdt, слой core: сообщения из каналов связи (веха C0; ТЗ 19.6, CH-10, CH-14, CH-18). Обращение создаётся и
// дополняется тем же кодом, что из почты: номер, сроки, линия, AI-помощник, правила и уведомления общие. Модуль
// каналов (hdh) передаёт два действия в транзакцию: claim блокирует его сырое событие и говорит, не разобрано ли оно
// уже (повтор задачи), record отмечает событие и пишет связи канала. Так сообщение появляется ровно один раз (CH-13).

export type ChannelIntakeHooks = {
  /** Начало транзакции: false, если событие уже разобрано. Тогда ничего не пишется. */
  claim(tx: Tx): Promise<boolean>;
  /** Конец транзакции: отметка события, связи диалога, подтверждение отправителю. */
  /** dueOn: срок первого ответа нового обращения (веха C1: бот называет его клиенту). */
  record(tx: Tx, out: { ticketId: string; number: number; messageId: string | null; dueOn?: Date | null }): Promise<void>;
};

/** group: автор из группы проекта (веха C2): видимость "организация", AI-помощник отвечает. */
export type ChannelSenderKind = 'linked' | 'phone_match' | 'guest' | 'group';

/** Обращение для правил выбора (19.6) и команд канала: без текста, только номер, тема, состояние. */
export type ChannelTicketBrief = { ticketId: string; number: number; title: string; status: TicketStatus; orgId: string; authorId: string; modifiedOn: Date; mergedIntoId: string | null; visibility: Visibility };

const BRIEF = {
  ticketId: tickets.ticketId,
  number: tickets.number,
  title: tickets.title,
  status: tickets.status,
  orgId: tickets.orgId,
  authorId: tickets.authorId,
  modifiedOn: tickets.modifiedOn,
  mergedIntoId: tickets.mergedIntoId,
  visibility: tickets.visibility,
};

/** Обращения по идентификаторам от имени системы: правила выбора обращения для диалога канала. */
export async function ticketBriefs(actor: SystemActor, ticketIds: string[]): Promise<ChannelTicketBrief[]> {
  if (ticketIds.length === 0) return [];
  return withActor(actor, (tx) => tx.select(BRIEF).from(tickets).where(inArray(tickets.ticketId, ticketIds.slice(0, 200))));
}

/**
 * Свои обращения отправителя от его имени (команды канала, C-I3): политика базы и условие автора вместе. Чужое
 * обращение организации не попадает даже привязанному: команда "мои обращения" показывает только свои.
 */
export async function ownTicketBriefs(client: ClientActor, opts: { number?: number; limit: number }): Promise<ChannelTicketBrief[]> {
  return withActor(client, (tx) =>
    tx
      .select(BRIEF)
      .from(tickets)
      .where(and(eq(tickets.authorId, client.userId), isNull(tickets.mergedIntoId), opts.number !== undefined ? eq(tickets.number, opts.number) : ne(tickets.status, 'closed')))
      .orderBy(desc(tickets.modifiedOn))
      .limit(opts.limit),
  );
}

/**
 * Публичное сообщение сотрудника, AI или системы для отправки в канал (CH-11): текст и число файлов. Заметка,
 * сообщение клиента и чужое обращение: null. Текст берётся в момент отправки, в очереди его нет.
 */
export async function messageForChannel(actor: SystemActor, messageId: string, ticketId: string): Promise<{ body: string; number: number; orgId: string; files: number; authorType: string; visibility: Visibility } | null> {
  return withActor(actor, async (tx) => {
    const row = (
      await tx
        .select({ body: ticketMessages.body, internal: ticketMessages.isInternal, authorType: ticketMessages.authorType, number: tickets.number, orgId: tickets.orgId, visibility: tickets.visibility })
        .from(ticketMessages)
        .innerJoin(tickets, eq(tickets.ticketId, ticketMessages.ticketId))
        .where(and(eq(ticketMessages.messageId, messageId), eq(ticketMessages.ticketId, ticketId)))
        .limit(1)
    )[0];
    if (!row || row.internal || row.authorType === 'client') return null;
    const files = (await tx.select({ n: sql<number>`count(*)::int` }).from(attachments).where(and(eq(attachments.messageId, messageId), eq(attachments.isInternal, false))))[0]?.n ?? 0;
    return { body: row.body, number: row.number, orgId: row.orgId, files, authorType: row.authorType, visibility: row.visibility };
  });
}

/** Файлов ответа в одном сообщении канала и их общий объём (веха C1, решение 9). */
const REPLY_FILES_MAX = 5;
const REPLY_FILES_TOTAL_BYTES = 50 * 1024 * 1024;

async function readAll(body: ReadableStream<Uint8Array>, max: number): Promise<Uint8Array | null> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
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

/**
 * Файлы ответа сотрудника для отправки в канал (веха C1, решение 9): только открытые клиенту, прошедшие антивирус и
 * не больше предела канала. left: сколько файлов остаётся только в портале (не проверены, велики, сверх числа).
 */
export async function replyFilesForChannel(actor: SystemActor, messageId: string, maxBytes: number): Promise<{ files: IntakeFile[]; left: number }> {
  const rows = await withActor(actor, (tx) =>
    tx
      .select({ fileName: attachments.fileName, mime: attachments.mime, size: attachments.size, storageKey: attachments.storageKey, scanStatus: attachments.scanStatus })
      .from(attachments)
      .where(and(eq(attachments.messageId, messageId), eq(attachments.isInternal, false)))
      .orderBy(attachments.createdOn)
      .limit(20),
  );
  const files: IntakeFile[] = [];
  let total = 0;
  for (const row of rows) {
    if (row.scanStatus !== 'clean' || row.size > maxBytes || files.length >= REPLY_FILES_MAX || total + row.size > REPLY_FILES_TOTAL_BYTES) continue;
    const data = await getStorage()
      .stream(row.storageKey)
      .then(({ body }) => readAll(body, Math.min(maxBytes, row.size)))
      .catch(() => null);
    if (!data) continue;
    files.push({ fileName: row.fileName, mime: row.mime, data });
    total += row.size;
  }
  return { files, left: rows.length - files.length };
}

export type NewChannelTicket = {
  orgId: string;
  authorId: string;
  sender: ChannelSenderKind;
  locale: 'ru' | 'uz' | 'en';
  title: string;
  body: string;
  source: TicketSource;
  files: IntakeFile[];
  /** Влияние, которое клиент выбрал кнопкой (веха C1, CH-23). Нет: "неудобство", как у письма. */
  impact?: Impact;
  /** Автор из группы опознан только по номеру (веха C2): пометка "отправитель не подтверждён". */
  unconfirmed?: boolean;
  /** Очередь из профиля аккаунта канала (план EXT1-3). Нет: первая линия. */
  queue?: Queue;
  /** false: в профиле аккаунта ответ AI выключен, помощник первой линии не запускается (план EXT1-3). */
  assistant?: boolean;
};

/**
 * Новое обращение из канала. Гость: служебная организация "Неопознанные", личное, без AI-помощника по существу
 * (CH-14, FR-EM-05). Опознанный по номеру: личное с отметкой "отправитель не подтверждён" (19.6, C-T4). Привязанный:
 * видимость "организация", как у письма опознанного пользователя. null: событие уже разобрано.
 */
export async function newChannelTicket(actor: SystemActor, input: NewChannelTicket, hooks: ChannelIntakeHooks): Promise<{ ticketId: string; number: number } | null> {
  const guest = input.sender === 'guest' || input.orgId === SERVICE_ORG_ID;
  const visibility: Visibility = guest || input.sender === 'phone_match' ? 'private' : 'org';
  const staged = await stageFiles(actor, { orgId: input.orgId, uploaderId: input.authorId }, input.files);
  const queued: string[] = [];
  let created: { ticketId: string; number: number } | null = null;
  await withActorForAuthor(actor, { orgId: input.orgId, userId: input.authorId }, async (tx) => {
    if (!(await hooks.claim(tx))) return;
    const ticket = await createEmailTicketTx(tx, {
      orgId: input.orgId,
      authorId: input.authorId,
      title: input.title,
      body: input.body,
      locale: input.locale,
      visibility,
      senderUnconfirmed: input.sender === 'phone_match' || input.unconfirmed === true,
      source: input.source,
      ...(input.impact ? { impact: input.impact } : {}),
      ...(input.queue ? { queue: input.queue } : {}),
    });
    queued.push(...(await attachStagedTx(tx, { ticketId: ticket.ticketId, messageId: null }, staged)));
    const due = (await tx.select({ due: tickets.firstResponseDueOn }).from(tickets).where(eq(tickets.ticketId, ticket.ticketId)).limit(1))[0]?.due ?? null;
    await hooks.record(tx, { ticketId: ticket.ticketId, number: ticket.number, messageId: null, dueOn: due });
    created = ticket;
  });
  const fresh = created as { ticketId: string; number: number } | null;
  if (fresh && !guest)
    await recordTicketSignature({ ticketId: fresh.ticketId, orgId: input.orgId, authorId: input.authorId, description: input.body, context: null, moduleId: null, countOrg: input.sender === 'linked' });
  // Помощник первой линии у опознанного отправителя; гость его не получает (CH-14). Ответ помощника в канал идёт с C1.
  if (fresh && !guest && input.assistant !== false) await startAssistant({ ticketId: fresh.ticketId, orgId: input.orgId });
  await afterCommit(fresh ? queued : []);
  return fresh;
}

/**
 * Обращение посетителя сайта при передаче сотруднику (веха C4; CH-05, CH-14, CH-44; план C4, решения 1, 5, 6; решение
 * 0269). Гость служебной организации, личное, источник chat, без AI-помощника. В той же транзакции режим live (событие
 * и журнал аудита) и резюме разговора с чат-ботом внутренней заметкой (пишет код, не модель), затем отметка сессии
 * ловушкой record. null: сессия уже передана (claim вернул false).
 */
export async function newVisitorChatTicket(
  actor: SystemActor,
  input: { authorId: string; locale: 'ru' | 'uz' | 'en'; title: string; body: string; note: string; queue?: Queue },
  hooks: ChannelIntakeHooks,
): Promise<{ ticketId: string; number: number } | null> {
  return newChannelTicket(
    actor,
    { orgId: SERVICE_ORG_ID, authorId: input.authorId, sender: 'guest', locale: input.locale, title: input.title, body: input.body, source: 'chat', files: [], ...(input.queue ? { queue: input.queue } : {}) },
    {
      claim: hooks.claim,
      record: async (tx, out) => {
        await setModeTx(tx, { ticketId: out.ticketId, orgId: SERVICE_ORG_ID, mode: 'async' }, 'live', { type: 'system', userId: null });
        await tx.insert(ticketMessages).values({ orgId: SERVICE_ORG_ID, ticketId: out.ticketId, authorType: 'system', body: input.note, isInternal: true, source: 'chat' });
        await hooks.record(tx, out);
      },
    },
  );
}

/**
 * clientKey: ключ сообщения с устройства (чат на сайте после передачи, C7): повтор отправки не пишет второго.
 * assistant: false у групповых чатов, где помощник отвечает один раз и ответ клиента передаёт обращение (19.7.7).
 */
export type ChannelReply = { ticketId: string; orgId: string; authorId: string; body: string; source: TicketSource; files: IntakeFile[]; clientKey?: string; assistant?: boolean };

/** Сообщение из канала в найденное обращение: как ответ клиента в портале. null: событие уже разобрано. */
export async function appendChannelMessage(actor: SystemActor, input: ChannelReply, hooks: ChannelIntakeHooks): Promise<{ messageId: string } | null> {
  const staged = await stageFiles(actor, { orgId: input.orgId, uploaderId: input.authorId }, input.files);
  const queued: string[] = [];
  let done: { messageId: string } | null = null;
  await withActor(actor, async (tx) => {
    if (!(await hooks.claim(tx))) return;
    const number = (await tx.select({ number: tickets.number }).from(tickets).where(eq(tickets.ticketId, input.ticketId)).limit(1))[0]?.number;
    if (number === undefined) throw new Error('hdt: обращение канала не найдено');
    const { messageId } = await clientReplyTx(tx, {
      orgId: input.orgId,
      ticketId: input.ticketId,
      authorId: input.authorId,
      body: input.body,
      source: input.source,
      hasFiles: input.files.length > 0,
      ...(input.clientKey ? { clientKey: input.clientKey } : {}),
    });
    queued.push(...(await attachStagedTx(tx, { ticketId: input.ticketId, messageId }, staged)));
    await hooks.record(tx, { ticketId: input.ticketId, number, messageId });
    done = { messageId };
  });
  const result = done as { messageId: string } | null;
  await afterCommit(result ? queued : []);
  // Ответ клиента в личном канале будит помощника, как ответ в портале (HDA2, Б1, FR-AI-09): иначе сторож через 60 с
  // передавал обращение с причиной ai_failure.
  if (result && input.assistant !== false) await assistantOnClientReply({ ticketId: input.ticketId, orgId: input.orgId });
  if (result) await thanksOnClientReply({ ticketId: input.ticketId, orgId: input.orgId });
  return result;
}

/** После фиксации: проверка вложений антивирусом, отправка очереди и разбор правил. */
async function afterCommit(attachmentIds: string[]): Promise<void> {
  for (const attachmentId of attachmentIds) await enqueue('attachment.scan', { attachmentId });
  await wakeOutbox();
  await wakeAutomation();
}
