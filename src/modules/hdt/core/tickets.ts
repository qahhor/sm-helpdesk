import 'server-only';
import { and, asc, desc, eq, getTableColumns, inArray, isNull, or, type SQL, sql } from 'drizzle-orm';
import { searchText } from '@/db/search';
import { cleanQuery } from '@/lib/search';
import { clientTextSearch, needsNumericSupplement, noteClientDrops, visibleTicketIds } from './text-search';
import type { Tx } from '@/db/client';
import { type ClientActor, type StaffActor, withActor } from '@/db/with-actor';
import { emitEventTx, TEXT_LIMITS, writeAudit } from '@/modules/hdc/api';
import { HdtError } from '../error';
import { ATTACHABLE_SCAN_STATUSES, type Impact, type IntakeChannel, type Priority, PRIORITY_BY_IMPACT, type Queue, TICKET_PAGE_SIZE, type TicketMode, type TicketSource, type TicketStatus, type TicketType, type Visibility } from '../pref';
import { attachments, teamItems, type TicketContext, ticketEvents, ticketMessages, tickets, ticketWatchers } from '../schema';
import { finalMainNumberTx } from './merged-into';
import { timelineWindowTx } from './timeline';
import { refreshSla } from './sla';
import { notifyTicketTx } from './notify';
import { withActorForAuthor } from './notice-identity';

// Модуль hdt, слой core: обращения. Операции с данными внутри withActor под ролью hub_app.
// Организация и автор берутся из актора; политики RLS и триггер t_hdt_tickets_client_guard страхуют.

/**
 * Второй слой изоляции (аудит 23.11.2026, находки P1 и S7): обращения организации клиента. Организация берётся из
 * актора. Политики RLS остаются первым слоем; условие в запросе даёт планировщику индекс по организации и держит
 * границу, если политика ослаблена ошибкой миграции.
 */
export function clientTicketScope(actor: ClientActor): SQL {
  return eq(tickets.orgId, actor.orgId);
}

/** Обращение организации клиента по номеру. */
export function clientTicketByNumber(actor: ClientActor, number: number): SQL {
  return and(clientTicketScope(actor), eq(tickets.number, number)) as SQL;
}

export type NewTicket = {
  title: string;
  description: string;
  type: TicketType;
  impact: Impact;
  visibility: Visibility;
  moduleId?: string;
  relatedNumber?: number;
  attachmentIds: string[];
  locale: string;
  /** Откуда пришло обращение клиента: портал, виджет (план M6, решение 12) или чат (C3). По умолчанию портал. */
  source?: 'portal' | 'widget_web' | 'widget_mobile' | 'chat';
  /** Режим: чат создаёт обращение сразу живым (C3, CH-36). По умолчанию обычный. */
  mode?: TicketMode;
  /** Контекст из Smartup: только у обращения из виджета. */
  context?: TicketContext | null;
  /** Ключ первого сообщения чата с устройства клиента (C7, поток Д): повтор отправки не создаёт второго обращения. */
  clientKey?: string;
};

/**
 * Обращение клиента одной транзакцией: строка обращения, прикреплённые загрузки, подписка автора,
 * событие создания и запись журнала аудита. Отменяют всё: чужая, уже прикреплённая или не прошедшая
 * проверку загрузка (file_unavailable) и невидимое связанное обращение (invalid_input).
 */
export async function createTicketTx(actor: ClientActor, input: NewTicket): Promise<{ ticketId: string; number: number }> {
  // Роль автора и привязка Telegram читаются до транзакции (проверка качества, Q2).
  return withActorForAuthor(actor, { orgId: actor.orgId, userId: actor.userId }, async (tx) => {
    let relatedTicketId: string | null = null;
    if (input.relatedNumber !== undefined) {
      const related = await tx.select({ ticketId: tickets.ticketId }).from(tickets).where(clientTicketByNumber(actor, input.relatedNumber)).limit(1);
      if (!related[0]) throw new HdtError('invalid_input');
      relatedTicketId = related[0].ticketId;
    }
    const priority = PRIORITY_BY_IMPACT[input.impact];
    const row = (
      await tx
        .insert(tickets)
        .values({
          orgId: actor.orgId,
          authorId: actor.userId,
          type: input.type,
          impact: input.impact,
          priority,
          visibility: input.visibility,
          title: input.title,
          description: input.description,
          locale: input.locale,
          moduleId: input.moduleId ?? null,
          relatedTicketId,
          source: input.source ?? 'portal',
          context: input.context ?? null,
          mode: input.mode ?? 'async',
          clientKey: input.clientKey ?? null,
        })
        .returning({ ticketId: tickets.ticketId, number: tickets.number })
    )[0] as { ticketId: string; number: number };
    if (input.attachmentIds.length > 0) {
      const attached = await tx
        .update(attachments)
        .set({ ticketId: row.ticketId })
        .where(
          and(
            inArray(attachments.attachmentId, input.attachmentIds),
            eq(attachments.uploaderId, actor.userId),
            isNull(attachments.ticketId),
            inArray(attachments.scanStatus, ATTACHABLE_SCAN_STATUSES),
          ),
        )
        .returning({ attachmentId: attachments.attachmentId });
      if (attached.length !== new Set(input.attachmentIds).size) throw new HdtError('file_unavailable');
    }
    await tx.insert(ticketWatchers).values({ orgId: actor.orgId, ticketId: row.ticketId, userId: actor.userId, source: 'author' });
    await tx.insert(ticketEvents).values({ orgId: actor.orgId, ticketId: row.ticketId, kind: 'created', actorType: 'client', actorId: actor.userId });
    // Событие для правил автоматизации в той же транзакции (FR-AUTO-02).
    await emitEventTx(tx, { orgId: actor.orgId, ticketId: row.ticketId, kind: 'ticket_created', payload: { source: input.source ?? 'portal', type: input.type, priority } });
    await writeAudit(tx, {
      action: 'ticket.created',
      objectType: 'ticket',
      objectId: row.ticketId,
      orgId: actor.orgId,
      diff: { type: input.type, priority, ...(input.source && input.source !== 'portal' ? { source: input.source } : {}) },
    });
    // Автор создал обращение сам: уведомление в портале сразу прочитано (проверка интерфейса, U16; решение 0165).
    await notifyTicketTx(tx, { ticketId: row.ticketId, kind: 'created', actorUserId: null, ownAction: true });
    // Сообщение дежурным о P1 (FR-SLA-07) ставит предустановленное правило по событию ticket_created (план M8,
    // задача 10): слой api будит разбор событий сразу после фиксации.
    return row;
  });
}

/**
 * Обращение от имени клиента (FR-AG-08): организация и автор выбраны сотрудником и уже проверены слоем api
 * (действующий участник организации). Источник staff, автор подписан, событие создания от сотрудника, журнал,
 * сроки от момента создания. Приоритет, выбранный сотрудником, сразу подтверждён.
 */
export async function createTicketForClientTx(
  actor: StaffActor,
  input: Omit<NewTicket, 'relatedNumber'> & { orgId: string; authorId: string; priority?: Priority; intakeChannel: IntakeChannel;
    split?: { ticketId: string; number: number; message: string; queue: Queue } },
  assign?: (tx: Tx, number: number) => Promise<void>,
): Promise<{ ticketId: string; number: number }> {
  return withActorForAuthor(actor, { orgId: input.orgId, userId: input.authorId }, async (tx) => {
    // Создание и связь атомарны. Под блокировкой сверяем автора, видимость и текст исходной реплики.
    if (input.split) {
      const [source] = await tx.select({ id: tickets.ticketId }).from(tickets)
        .innerJoin(ticketMessages, eq(ticketMessages.ticketId, tickets.ticketId))
        .where(and(eq(tickets.ticketId, input.split.ticketId), eq(tickets.orgId, input.orgId), eq(tickets.authorId, input.authorId),
          eq(tickets.queue, input.split.queue), eq(tickets.visibility, input.visibility), eq(tickets.senderUnconfirmed, false),
          isNull(tickets.mergedIntoId), sql`${tickets.status} <> 'closed'`, eq(ticketMessages.messageId, input.split.message),
          eq(ticketMessages.authorType, 'client'), eq(ticketMessages.authorId, input.authorId),
          eq(ticketMessages.isInternal, false), eq(ticketMessages.body, input.description))).for('update', { of: tickets });
      if (!source) throw new HdtError('changed');
      const [previous] = await tx.select({ id: teamItems.itemId }).from(teamItems).where(eq(teamItems.messageId, input.split.message));
      if (previous) throw new HdtError('changed');
    }
    const priority = input.priority ?? PRIORITY_BY_IMPACT[input.impact];
    const [row] = await tx
      .insert(tickets)
      .values({
        orgId: input.orgId,
        authorId: input.authorId,
        type: input.type,
        impact: input.impact,
        priority,
        priorityConfirmed: input.priority !== undefined,
        visibility: input.visibility,
        title: input.title,
        description: input.description,
        locale: input.locale,
        moduleId: input.moduleId ?? null,
        source: 'staff',
        intakeChannel: input.intakeChannel,
        ...(input.split?.queue === 'sales' ? { queue: 'sales' as const } : {}),
        // Обращение от продаж сразу в линии продаж (EXT1-5, решение 0348): иначе продажи не смогли бы его вести.
        ...(actor.staffRole === 'sales' ? { queue: 'sales' as const } : {}),
      })
      .returning({ ticketId: tickets.ticketId, number: tickets.number });
    if (!row) throw new Error('hdt: обращение не создано');
    if (input.attachmentIds.length > 0) {
      const attached = await tx
        .update(attachments)
        .set({ ticketId: row.ticketId })
        .where(
          and(
            inArray(attachments.attachmentId, input.attachmentIds),
            eq(attachments.uploaderId, actor.userId),
            eq(attachments.orgId, input.orgId),
            isNull(attachments.ticketId),
            inArray(attachments.scanStatus, ATTACHABLE_SCAN_STATUSES),
          ),
        )
        .returning({ attachmentId: attachments.attachmentId });
      if (attached.length !== new Set(input.attachmentIds).size) throw new HdtError('file_unavailable');
    }
    if (input.split) {
      await tx.insert(teamItems).values({ kind: 'split', ticketId: input.split.ticketId, relatedId: row.ticketId, messageId: input.split.message });
      await writeAudit(tx, { action: 'ticket.team', objectType: 'ticket', objectId: input.split.ticketId, orgId: input.orgId,
        diff: { kind: 'split', number: row.number, messageId: input.split.message } });
    }
    await tx.insert(ticketWatchers).values({ orgId: input.orgId, ticketId: row.ticketId, userId: input.authorId, source: 'author' });
    await tx.insert(ticketEvents).values({ orgId: input.orgId, ticketId: row.ticketId, kind: 'created', actorType: 'staff', actorId: actor.userId });
    await emitEventTx(tx, { orgId: input.orgId, ticketId: row.ticketId, kind: 'ticket_created', payload: { source: 'staff', type: input.type, priority } });
    await writeAudit(tx, {
      action: 'ticket.created',
      objectType: 'ticket',
      objectId: row.ticketId,
      orgId: input.orgId,
      diff: { type: input.type, priority, source: 'staff', authorId: input.authorId, intakeChannel: input.intakeChannel },
    });
    await refreshSla(tx, row.ticketId, new Date());
    await notifyTicketTx(tx, { ticketId: row.ticketId, kind: 'created', actorUserId: actor.userId });
    // Выбранный исполнитель записывается до фиксации создания, включая историю и аудит.
    if (assign) await assign(tx, row.number);
    return row;
  });
}

/**
 * Обращение из письма (FR-EM-01, FR-EM-10, решение 19 вехи M4) в транзакции разбора письма: тип question, влияние
 * minor, P3 без подтверждения, источник email. Автор и организация определены разбором по адресу и DMARC, не письмом.
 * Подписка автора, событие создания от клиента, журнал, сроки от момента создания.
 */
export async function createEmailTicketTx(
  tx: Tx,
  input: {
    orgId: string;
    authorId: string;
    title: string;
    body: string;
    locale: string;
    visibility: Visibility;
    senderUnconfirmed: boolean;
    source?: TicketSource;
    impact?: Impact;
    queue?: Queue;
    /** Прежнее обращение той же организации: ответ письмом на закрытое дольше срока (FR-TK-12; HDT2, Б19). */
    relatedTicketId?: string;
  },
): Promise<{ ticketId: string; number: number }> {
  // Письмо или сообщение канала (веха C0, CH-10): тот же путь создания, отличается только источник.
  const source = input.source ?? 'email';
  // Влияние выбрал клиент кнопкой в канале (веха C1, CH-23); у письма "неудобство".
  const impact: Impact = input.impact ?? 'minor';
  const priority = PRIORITY_BY_IMPACT[impact];
  const [row] = await tx
    .insert(tickets)
    .values({
      orgId: input.orgId,
      authorId: input.authorId,
      type: 'question',
      impact,
      priority,
      visibility: input.visibility,
      title: input.title,
      description: input.body,
      locale: input.locale,
      source,
      senderUnconfirmed: input.senderUnconfirmed,
      // Очередь из профиля аккаунта канала (план EXT1-3); у письма и канала без профиля первая линия.
      ...(input.queue ? { queue: input.queue } : {}),
      ...(input.relatedTicketId ? { relatedTicketId: input.relatedTicketId } : {}),
    })
    .returning({ ticketId: tickets.ticketId, number: tickets.number });
  if (!row) throw new Error('hdt: обращение из письма или канала не создано');
  await tx.insert(ticketWatchers).values({ orgId: input.orgId, ticketId: row.ticketId, userId: input.authorId, source: 'author' });
  await tx.insert(ticketEvents).values({ orgId: input.orgId, ticketId: row.ticketId, kind: 'created', actorType: 'client', actorId: input.authorId });
  await emitEventTx(tx, { orgId: input.orgId, ticketId: row.ticketId, kind: 'ticket_created', payload: { source, type: 'question', priority } });
  await writeAudit(tx, {
    action: 'ticket.created',
    objectType: 'ticket',
    objectId: row.ticketId,
    orgId: input.orgId,
    diff: { type: 'question', priority, source, authorId: input.authorId },
  });
  await refreshSla(tx, row.ticketId, new Date());
  return row;
}

// --- Чтение ---

export type ListFilters = {
  mineOnly: boolean;
  statuses?: TicketStatus[];
  type?: TicketType;
  /** Номер и текст ищутся через "или": цифры могут быть и номером обращения, и частью описания. */
  number?: number;
  text?: string;
  /** Курсор: время изменения текстом базы (с микросекундами, Date их теряет) и идентификатор. */
  after?: { modifiedOn: string; ticketId: string };
};

export type ListedTicket = {
  ticketId: string;
  number: number;
  title: string;
  status: TicketStatus;
  type: TicketType;
  visibility: Visibility;
  authorId: string;
  modifiedOn: Date;
  modifiedOnText: string;
};

/** Обращения, видимые актору (политики RLS), новые изменения первыми, на одну строку больше страницы. */
export async function listTicketRows(actor: ClientActor, filters: ListFilters): Promise<{ rows: ListedTicket[]; basic: boolean }> {
  const where: SQL[] = [clientTicketScope(actor)];
  if (filters.mineOnly) where.push(eq(tickets.authorId, actor.userId));
  if (filters.statuses) where.push(inArray(tickets.status, filters.statuses));
  if (filters.type) where.push(eq(tickets.type, filters.type));
  // Поиск: номер обращения или текст темы и описания. Цифры ищутся и как номер, и как текст (код ошибки, документ).
  const search: SQL[] = [];
  if (filters.number !== undefined) search.push(eq(tickets.number, filters.number));
  // Текст ищет Typesense с ключом организации актора (план W6, задача 8, решение 5); строки читаются ниже под RLS.
  // При неполном индексе ищем в SQL.
  const found = filters.text ? await clientTextSearch(actor, filters.text) : null;
  if (found) {
    if (found.ids.length > 0) search.push(inArray(tickets.ticketId, found.ids));
    // Проверка после (решение 2) на первой странице: чужое, что отбросила политика, даёт событие и сигнал.
    if (!filters.after && found.ids.length > 0) await noteClientDrops(actor, found.ids, await visibleTicketIds(actor, found.ids));
  }
  if (filters.text && needsNumericSupplement(filters.text)) {
    // Сначала проверяем цифры. Все слова обязательны, но могут быть в разных полях.
    // Совпадения по части числа дополняют точные из индекса под теми же RLS и до курсора и LIMIT.
    const terms = [...new Set(cleanQuery(filters.text).split(' '))].reverse();
    search.push(and(...terms.map(term => or(
      searchText(tickets.title, term),
      searchText(tickets.description, term, { typoPrefix: TEXT_LIMITS.ticketDescription }),
    )))!);
  } else if (filters.text && !found) search.push(searchText(tickets.title, filters.text), searchText(tickets.description, filters.text, 'long'));
  if (search.length > 0) where.push(or(...search) as SQL);
  else if (found) where.push(sql`false`);
  if (filters.after) where.push(sql`(${tickets.modifiedOn}, ${tickets.ticketId}) < (${filters.after.modifiedOn}::timestamptz, ${filters.after.ticketId}::uuid)`);
  const rows = await withActor(actor, (tx) =>
    tx
      .select({
        ticketId: tickets.ticketId,
        number: tickets.number,
        title: tickets.title,
        status: tickets.status,
        type: tickets.type,
        visibility: tickets.visibility,
        authorId: tickets.authorId,
        modifiedOn: tickets.modifiedOn,
        modifiedOnText: sql<string>`${tickets.modifiedOn}::text`,
      })
      .from(tickets)
      .where(and(...where))
      .orderBy(desc(tickets.modifiedOn), desc(tickets.ticketId))
      .limit(TICKET_PAGE_SIZE + 1),
  );
  return { rows, basic: !!filters.text && !found };
}

/** Видно ли актору обращение с этим номером (политики RLS). Одна строка без сообщений и файлов. */
export async function ticketExists(actor: ClientActor, number: number): Promise<boolean> {
  return (await clientTicketId(actor, number)) !== null;
}

/** Идентификатор своего обращения по номеру, под актором клиента (те же правила, что у чтения обращения). */
export async function clientTicketId(actor: ClientActor, number: number): Promise<string | null> {
  const rows = await withActor(actor, (tx) => tx.select({ ticketId: tickets.ticketId }).from(tickets).where(clientTicketByNumber(actor, number)).limit(1));
  return rows[0]?.ticketId ?? null;
}

/**
 * Колонки обращения, которые читает клиент: все, кроме заметки руководителя о разборе оценки (FR-MET-07), отметки
 * "откуда пришло" (план M9, решение 12), отметки "ответ уже был в знаниях" (волна W9, решение 0184) и сигнатуры ошибки (план M5, задача 8: по сигнатуре видно, у кого ещё та же
 * ошибка). Политики RLS закрывают строки, а не колонки, поэтому внутренние колонки запрос клиента не выбирает вовсе.
 */
const STAFF_ONLY_TICKET_COLUMNS = ['csatReviewNote', 'csatReviewedBy', 'csatReviewedOn', 'errorSignature', 'intakeChannel', 'knowledgeArticleId', 'knowledgeMarkedBy', 'knowledgeMarkedOn', 'slaTerms'] as const;
type StaffOnlyColumn = (typeof STAFF_ONLY_TICKET_COLUMNS)[number];
const allTicketColumns = getTableColumns(tickets);
const clientTicketColumns = Object.fromEntries(
  Object.entries(allTicketColumns).filter(([name]) => !(STAFF_ONLY_TICKET_COLUMNS as readonly string[]).includes(name)),
) as Omit<typeof allTicketColumns, StaffOnlyColumn>;
export type TicketRecord = Omit<typeof tickets.$inferSelect, StaffOnlyColumn>;
export type MessageRecord = Pick<typeof ticketMessages.$inferSelect, 'messageId' | 'authorId' | 'authorType' | 'body' | 'createdOn' | 'isAuto' | 'aiPayload' | 'broadcastId'>;
export type EventRecord = Pick<typeof ticketEvents.$inferSelect, 'kind' | 'actorType' | 'actorId' | 'payload' | 'createdOn'>;
export type AttachmentRecord = Pick<
  typeof attachments.$inferSelect,
  'attachmentId' | 'messageId' | 'uploaderId' | 'fileName' | 'mime' | 'size' | 'scanStatus' | 'scanSignature' | 'createdOn'
>;

/**
 * Обращение по номеру со всем, что видит актор: политики RLS не отдают внутренние заметки, события и
 * чужие непроверенные вложения. Невидимое и несуществующее обращение: пусто.
 */
export async function readTicket(
  actor: ClientActor,
  number: number,
  limit: number,
): Promise<{ ticket: TicketRecord; messages: MessageRecord[]; events: EventRecord[]; attachments: AttachmentRecord[]; hasEarlier: boolean; liveSince: string; watching: boolean; relatedNumber: number | null; mergedIntoNumber: number | null } | null> {
  return withActor(actor, async (tx) => {
    const ticket = (await tx.select(clientTicketColumns).from(tickets).where(clientTicketByNumber(actor, number)).limit(1))[0];
    if (!ticket) return null;
    // Последние записи истории, а не вся переписка (аудит 23.11.2026, находка P11). Окно считается под политиками
    // клиента: внутренние заметки и события в него не входят.
    const window = await timelineWindowTx(tx, ticket.ticketId, limit);
    const messages = window.messageIds.length === 0 ? [] : await tx
      .select({
        messageId: ticketMessages.messageId,
        authorId: ticketMessages.authorId,
        authorType: ticketMessages.authorType,
        body: ticketMessages.body,
        isAuto: ticketMessages.isAuto,
        broadcastId: ticketMessages.broadcastId,
        aiPayload: ticketMessages.aiPayload,
        createdOn: ticketMessages.createdOn,
      })
      .from(ticketMessages)
      .where(inArray(ticketMessages.messageId, window.messageIds))
      .orderBy(asc(ticketMessages.createdOn), asc(ticketMessages.messageId));
    const events = window.eventIds.length === 0 ? [] : await tx
      .select({ kind: ticketEvents.kind, actorType: ticketEvents.actorType, actorId: ticketEvents.actorId, payload: ticketEvents.payload, createdOn: ticketEvents.createdOn })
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
        createdOn: attachments.createdOn,
      })
      .from(attachments)
      // Файлы показанных сообщений и файлы без сообщения (аудит удобства 06.12.2026, П7; план UX7, решение 10).
      .where(and(eq(attachments.ticketId, ticket.ticketId), window.messageIds.length === 0 ? isNull(attachments.messageId) : or(inArray(attachments.messageId, window.messageIds), isNull(attachments.messageId))))
      .orderBy(asc(attachments.createdOn), asc(attachments.attachmentId));
    const watching =
      (await tx.select({ id: ticketWatchers.watcherId }).from(ticketWatchers).where(and(eq(ticketWatchers.ticketId, ticket.ticketId), eq(ticketWatchers.userId, actor.userId))).limit(1))
        .length > 0;
    const relatedNumber = ticket.relatedTicketId
      ? ((await tx.select({ number: tickets.number }).from(tickets).where(eq(tickets.ticketId, ticket.relatedTicketId)).limit(1))[0]?.number ?? null)
      : null;
    // Номер основного только если основное видно этому клиенту (решение 4 плана M3): запрос идёт под его политикой.
    const mergedIntoNumber = await finalMainNumberTx(tx, ticket.mergedIntoId);
    const liveSince = window.lastShownIso ?? ticket.createdOn.toISOString();
    return { ticket, messages, events, attachments: files, hasEarlier: window.hasEarlier, liveSince, watching, relatedNumber, mergedIntoNumber };
  });
}
