import 'server-only';
import { and, asc, desc, eq, inArray, isNull, like, or, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { type StaffActor, withActor } from '@/db/with-actor';
import { writeAudit } from '@/modules/hdc/api';
import { type Tag, tagsByIdTx } from '@/modules/hdr/api';
import { attachments, lineTransfers, ticketEvents, ticketMessages, ticketReads, tickets } from '../schema';
import { finalMainNumberTx } from './merged-into';
import { agentTimelineTx, type TimelineWindow } from './timeline';

// Модуль hdt, слой core: обращение глазами сотрудника (FR-AG-04, FR-AG-05, UX-A-15; план M3, задача 6).
// Сотрудник видит всё: заметки, внутренние события, файлы любого состояния (5.3). Скачать можно только чистый файл.

/** Открытие обращения сотрудником пишется в журнал аудита не чаще раза в это число минут на пару сотрудник и обращение. */
const VIEW_LOG_EVERY_MIN = 60;

export type AgentTicketRecord = typeof tickets.$inferSelect;
export type AgentMessageRecord = Pick<typeof ticketMessages.$inferSelect, 'messageId' | 'authorId' | 'authorType' | 'body' | 'isInternal' | 'createdOn' | 'isAuto' | 'agentNoteKind' | 'source'> & { aiKind: string | null };
export type AgentEventRecord = Pick<typeof ticketEvents.$inferSelect, 'eventId' | 'kind' | 'actorType' | 'actorId' | 'payload' | 'isInternal' | 'createdOn'>;
export type AgentAttachmentRecord = Pick<
  typeof attachments.$inferSelect,
  'attachmentId' | 'messageId' | 'uploaderId' | 'fileName' | 'mime' | 'size' | 'scanStatus' | 'scanSignature' | 'isInternal' | 'createdOn'
>;

const due = sql<boolean>`(${ticketReads.viewLoggedOn} is null or ${ticketReads.viewLoggedOn} < now() - make_interval(mins => ${VIEW_LOG_EVERY_MIN}))`;

/** След доступа к переписке в журнале. Возвращает прошлый визит, не меняя его. */
export async function logStaffTicketAccessTx(
  tx: Tx,
  actor: StaffActor,
  ticket: Pick<AgentTicketRecord, 'ticketId' | 'orgId' | 'number'>,
  visit?: { seenOn: Date | null; due: boolean },
) {
  // Чтение обращения сотрудником оставляет след в журнале аудита (аудит 23.11.2026, находка S8), не чаще раза
  // в час на пару сотрудник и обращение. Запись идёт на сервере в транзакции чтения: от действий страницы она
  // не зависит, её нельзя пропустить, отключив скрипты. Отметку "просмотрено" (seen_on) эта запись не трогает.
  // Пора ли писать, читается вместе с отметкой по времени базы: в пределах часа показ строку не пишет (аудит
  // удобства 06.12.2026, П11; план UX7, решение 13). Условие в самой вставке остаётся: два одновременных показа
  // увидят "пора" оба, а запись в журнал сделает только тот, чья вставка изменила строку.
  const read = visit ?? (await tx
    .select({ seenOn: ticketReads.seenOn, due })
    .from(ticketReads)
    .where(and(eq(ticketReads.ticketId, ticket.ticketId), eq(ticketReads.userId, actor.userId))))[0];
  if (!read || read.due) {
    const logged = await tx
      .insert(ticketReads)
      .values({ ticketId: ticket.ticketId, userId: actor.userId, viewLoggedOn: sql`now()` })
      .onConflictDoUpdate({ target: [ticketReads.ticketId, ticketReads.userId], set: { viewLoggedOn: sql`now()` }, setWhere: due })
      .returning({ ticketId: ticketReads.ticketId });
    if (logged.length > 0)
      await writeAudit(tx, { action: 'ticket.viewed_by_staff', objectType: 'ticket', objectId: ticket.ticketId, orgId: ticket.orgId, diff: { number: ticket.number } });
  }
  return read?.seenOn ?? null;
}

export async function readAgentTicketTx(
  actor: StaffActor,
  number: number,
  limit: number,
): Promise<{
  ticket: AgentTicketRecord;
  messages: AgentMessageRecord[];
  events: AgentEventRecord[];
  attachments: AgentAttachmentRecord[];
  seenOn: Date | null;
  /** Окно истории: порядок записей, есть ли записи раньше, время самой новой записи всей истории. */
  window: Pick<TimelineWindow, 'order' | 'hasEarlier' | 'latestOn'>;
  /** Последняя передача; срок "взять" по текущему приоритету пересчитывает вызывающий (HDT2, К18). */
  transfer: { toLine: string; pickupDueOn: Date | null; pickedUpOn: Date | null; createdOn: Date } | null;
  mergedIntoNumber: number | null;
  tags: Tag[];
  /** Последняя записка второй линии AI-сотрудника (веха M8b, решение 19): показывается в окне передачи как черновик. */
  agentMemo: { body: string; createdOn: Date } | null;
  /** Источник последнего сообщения клиента (веха C0, CH-11): канал ответа по умолчанию. */
  lastClientSource: string | null;
  /** Все смены режима обращения (веха CA, CH-53): значок "чат" у сообщений, написанных в живом режиме. */
  modeChanges: { at: Date; from: 'async' | 'live'; to: 'async' | 'live' }[];
} | null> {
  return withActor(actor, async (tx) => {
    // Последняя передача, отметка визита и теги в порядке постановки на момент чтения обращения.
    const lastTransfer = tx.select({
      toLine: lineTransfers.toLine,
      pickupDueOn: lineTransfers.pickupDueOn,
      pickedUpOn: lineTransfers.pickedUpOn,
      createdOn: lineTransfers.createdOn,
    }).from(lineTransfers).where(eq(lineTransfers.ticketId, tickets.ticketId)).orderBy(desc(lineTransfers.createdOn)).limit(1).as('transfer');
    const [record] = await tx.select({
      ticket: tickets,
      seenOn: ticketReads.seenOn,
      due,
      transfer: {
        toLine: lastTransfer.toLine,
        pickupDueOn: lastTransfer.pickupDueOn,
        pickedUpOn: lastTransfer.pickedUpOn,
        createdOn: lastTransfer.createdOn,
      },
      tagIds: sql<string[]>`array(select tag_id from hdt_ticket_tags where ticket_id = ${tickets.ticketId}
        order by created_on, ticket_tag_id)`,
    })
      .from(tickets)
      .leftJoin(ticketReads, and(eq(ticketReads.ticketId, tickets.ticketId), eq(ticketReads.userId, actor.userId)))
      .leftJoinLateral(lastTransfer, sql`true`)
      .where(eq(tickets.number, number))
      .limit(1);
    if (!record) return null;
    const { ticket } = record;
    const { messages, events, window, lastClientSource, agentMemo, modeChanges } = await agentTimelineTx(tx, ticket.ticketId, limit);
    const messageIds = messages.map(message => message.messageId);
    const files = await tx
      .select({
        attachmentId: attachments.attachmentId,
        messageId: attachments.messageId,
        uploaderId: attachments.uploaderId,
        fileName: attachments.fileName,
        mime: attachments.mime,
        size: attachments.size,
        scanStatus: attachments.scanStatus,
        scanSignature: attachments.scanSignature,
        isInternal: attachments.isInternal,
        createdOn: attachments.createdOn,
      })
      .from(attachments)
      // Файлы показанных сообщений и файлы без сообщения, а не все файлы обращения (аудит удобства 06.12.2026, П7;
      // план UX7, решение 10): файлы сообщений вне окна страница не показывает.
      .where(and(eq(attachments.ticketId, ticket.ticketId), messageIds.length === 0 ? isNull(attachments.messageId) : or(inArray(attachments.messageId, messageIds), isNull(attachments.messageId))))
      .orderBy(asc(attachments.createdOn), asc(attachments.attachmentId));
    const seenOn = await logStaffTicketAccessTx(tx, actor, ticket, record);
    const mergedIntoNumber = await finalMainNumberTx(tx, ticket.mergedIntoId);
    const tagsById = await tagsByIdTx(tx, record.tagIds);
    const tags = record.tagIds.flatMap(id => tagsById.get(id) ?? []);
    return {
      ticket,
      messages,
      events,
      attachments: files,
      seenOn,
      window,
      transfer: record.transfer,
      mergedIntoNumber,
      tags,
      agentMemo,
      // Сообщений клиента ещё нет: обращение создано первым сообщением, источник у самого обращения.
      lastClientSource: lastClientSource ?? ticket.source,
      modeChanges,
    };
  });
}

/** Отметка просмотра: своя строка сотрудника, время базы. */
export async function markReadTx(actor: StaffActor, ticketId: string): Promise<void> {
  await withActor(actor, (tx) =>
    tx
      .insert(ticketReads)
      .values({ ticketId, userId: actor.userId, seenOn: sql`now()` })
      .onConflictDoUpdate({ target: [ticketReads.ticketId, ticketReads.userId], set: { seenOn: sql`now()` } }),
  );
}

/** Файл, который сотрудник может открыть: проверенный чистый и уже перенесённый из карантина. */
export async function findStaffDownloadableTx(actor: StaffActor, attachmentId: string): Promise<{ storageKey: string; fileName: string; mime: string } | null> {
  return withActor(actor, async (tx) => {
    const [row] = await tx
      .select({ storageKey: attachments.storageKey, fileName: attachments.fileName, mime: attachments.mime, orgId: attachments.orgId, ticketId: attachments.ticketId })
      .from(attachments)
      .where(and(eq(attachments.attachmentId, attachmentId), eq(attachments.scanStatus, 'clean'), like(attachments.storageKey, 'files/%')))
      .limit(1);
    if (!row) return null;
    // Каждая выданная ссылка на файл записана в журнал аудита (находка S8). Имени файла в записи нет: в нём бывают личные данные.
    await writeAudit(tx, { action: 'attachment.downloaded_by_staff', objectType: 'attachment', objectId: attachmentId, orgId: row.orgId, diff: { ticketId: row.ticketId } });
    return { storageKey: row.storageKey, fileName: row.fileName, mime: row.mime };
  });
}
