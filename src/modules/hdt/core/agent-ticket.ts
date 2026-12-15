import 'server-only';
import { and, asc, desc, eq, inArray, isNull, like, or, sql } from 'drizzle-orm';
import { type StaffActor, withActor } from '@/db/with-actor';
import { writeAudit } from '@/modules/hdc/api';
import type { Tag } from '@/modules/hdr/api';
import { attachments, lineTransfers, ticketEvents, ticketMessages, ticketReads, tickets } from '../schema';
import { pickupDueTx } from './lines';
import { finalMainNumberTx } from './merged-into';
import { ticketTagsTx } from './tags';
import { type TimelineWindow, timelineWindowTx } from './timeline';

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
  transfer: { toLine: string; pickupDueOn: Date | null; pickedUpOn: Date | null } | null;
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
    const [ticket] = await tx.select().from(tickets).where(eq(tickets.number, number)).limit(1);
    if (!ticket) return null;
    // Последние записи истории, а не вся переписка (аудит 23.11.2026, находка P11).
    const window = await timelineWindowTx(tx, ticket.ticketId, limit, { skipCreated: true });
    const messages = window.messageIds.length === 0 ? [] : await tx
      .select({
        messageId: ticketMessages.messageId,
        authorId: ticketMessages.authorId,
        authorType: ticketMessages.authorType,
        body: ticketMessages.body,
        isInternal: ticketMessages.isInternal,
        createdOn: ticketMessages.createdOn,
        isAuto: ticketMessages.isAuto,
        agentNoteKind: ticketMessages.agentNoteKind,
        source: ticketMessages.source,
        aiKind: sql<string | null>`${ticketMessages.aiPayload} ->> 'kind'`,
      })
      .from(ticketMessages)
      .where(inArray(ticketMessages.messageId, window.messageIds))
      .orderBy(asc(ticketMessages.createdOn), asc(ticketMessages.messageId));
    const events = window.eventIds.length === 0 ? [] : await tx
      .select({
        eventId: ticketEvents.eventId,
        kind: ticketEvents.kind,
        actorType: ticketEvents.actorType,
        actorId: ticketEvents.actorId,
        payload: ticketEvents.payload,
        isInternal: ticketEvents.isInternal,
        createdOn: ticketEvents.createdOn,
      })
      .from(ticketEvents)
      .where(inArray(ticketEvents.eventId, window.eventIds))
      .orderBy(asc(ticketEvents.createdOn), asc(ticketEvents.eventId));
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
      .where(and(eq(attachments.ticketId, ticket.ticketId), window.messageIds.length === 0 ? isNull(attachments.messageId) : or(inArray(attachments.messageId, window.messageIds), isNull(attachments.messageId))))
      .orderBy(asc(attachments.createdOn), asc(attachments.attachmentId));
    const [lastTransfer] = await tx
      .select({ toLine: lineTransfers.toLine, pickupDueOn: lineTransfers.pickupDueOn, pickedUpOn: lineTransfers.pickedUpOn, createdOn: lineTransfers.createdOn })
      .from(lineTransfers)
      .where(eq(lineTransfers.ticketId, ticket.ticketId))
      .orderBy(desc(lineTransfers.createdOn))
      .limit(1);
    // Срок "взять в работу" по текущему приоритету (HDT1, Б6; ТЗ стр. 3260, решение 0552): подъём до P1 после передачи
    // сокращает срок. Считается при показе от момента передачи: строку передачи после записи не меняют (0025).
    // Календарь без рабочего времени: остаётся срок, записанный при передаче.
    const transfer = lastTransfer && !lastTransfer.pickedUpOn && lastTransfer.toLine !== 'l1' && lastTransfer.toLine !== 'sales' && lastTransfer.pickupDueOn
      ? { ...lastTransfer, pickupDueOn: await pickupDueTx(tx, ticket.priority, lastTransfer.createdOn).catch(() => lastTransfer.pickupDueOn) }
      : lastTransfer;
    // Чтение обращения сотрудником оставляет след в журнале аудита (аудит 23.11.2026, находка S8), не чаще раза
    // в час на пару сотрудник и обращение. Запись идёт на сервере в транзакции чтения: от действий страницы она
    // не зависит, её нельзя пропустить, отключив скрипты. Отметку "просмотрено" (seen_on) эта запись не трогает.
    // Пора ли писать, читается вместе с отметкой по времени базы: в пределах часа показ строку не пишет (аудит
    // удобства 06.12.2026, П11; план UX7, решение 13). Условие в самой вставке остаётся: два одновременных показа
    // увидят "пора" оба, а запись в журнал сделает только тот, чья вставка изменила строку.
    const due = sql<boolean>`(${ticketReads.viewLoggedOn} is null or ${ticketReads.viewLoggedOn} < now() - make_interval(mins => ${VIEW_LOG_EVERY_MIN}))`;
    const [read] = await tx
      .select({ seenOn: ticketReads.seenOn, due })
      .from(ticketReads)
      .where(and(eq(ticketReads.ticketId, ticket.ticketId), eq(ticketReads.userId, actor.userId)));
    if (!read || read.due) {
      const logged = await tx
        .insert(ticketReads)
        .values({ ticketId: ticket.ticketId, userId: actor.userId, viewLoggedOn: sql`now()` })
        .onConflictDoUpdate({ target: [ticketReads.ticketId, ticketReads.userId], set: { viewLoggedOn: sql`now()` }, setWhere: due })
        .returning({ ticketId: ticketReads.ticketId });
      if (logged.length > 0)
        await writeAudit(tx, { action: 'ticket.viewed_by_staff', objectType: 'ticket', objectId: ticket.ticketId, orgId: ticket.orgId, diff: { number: ticket.number } });
    }
    const mergedIntoNumber = await finalMainNumberTx(tx, ticket.mergedIntoId);
    const tags = (await ticketTagsTx(tx, [ticket.ticketId])).get(ticket.ticketId) ?? [];
    // Записка второй линии, источник последнего сообщения клиента и смены режима одним запросом (план HDT1, М8): три
    // подзапроса по индексам сообщений и событий обращения, без трёх отдельных обходов в базу.
    // Смены режима всей истории, а не только окна: режим на момент старого сообщения (веха CA, CH-53).
    const sideResult = await tx.execute<{ memo_body: string | null; memo_on: Date | string | null; last_client_source: string | null; modes: { at: string; payload: Record<string, unknown> | null }[] | null }>(sql`
      select memo.body as memo_body, memo.created_on as memo_on,
             (select m.source from hdt_ticket_messages m
               where m.ticket_id = ${ticket.ticketId} and m.author_type = 'client'
               order by m.created_on desc limit 1) as last_client_source,
             (select coalesce(json_agg(json_build_object('at', e.created_on, 'payload', e.payload) order by e.created_on), '[]'::json)
                from (select created_on, payload from hdt_ticket_events
                       where ticket_id = ${ticket.ticketId} and kind = 'mode'
                       order by created_on limit 500) e) as modes
        from (select 1) one
        left join lateral (select m.body, m.created_on from hdt_ticket_messages m
                            where m.ticket_id = ${ticket.ticketId} and m.author_type = 'agent' and m.agent_note_kind = 'handoff_memo'
                            order by m.created_on desc limit 1) memo on true`);
    const side = sideResult.rows[0];
    const memo = side?.memo_body != null && side.memo_on != null ? { body: side.memo_body, createdOn: new Date(side.memo_on) } : null;
    const modeOf = (value: unknown) => (value === 'live' ? 'live' : 'async') as 'async' | 'live';
    const modeChanges = (side?.modes ?? []).map((r) => {
      const payload = (r.payload ?? {}) as Record<string, unknown>;
      return { at: new Date(r.at), from: modeOf(payload.from), to: modeOf(payload.to) };
    });
    const lastClient = side?.last_client_source != null ? { source: side.last_client_source } : undefined;
    return {
      ticket,
      messages,
      events,
      attachments: files,
      seenOn: read?.seenOn ?? null,
      window,
      transfer: transfer ?? null,
      mergedIntoNumber,
      tags,
      agentMemo: memo ?? null,
      // Сообщений клиента ещё нет: обращение создано первым сообщением, источник у самого обращения.
      lastClientSource: lastClient?.source ?? ticket.source,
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
