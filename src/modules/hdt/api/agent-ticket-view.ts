import 'server-only';
import { namesOf, type OrgSummary, orgSummaries, type StaffContext, verifiedEmails } from '@/modules/hdu/api';
import { guestSenders, SERVICE_ORG_ID } from '@/modules/hdu/api/guests';
import { threadDeliveryStates, undeliveredMessages } from '@/modules/hdn/api/outbox';
import { type Tag } from '@/modules/hdr/api';
import { loadSlaConfigForRequest } from '@/modules/hdr/api';
import { calendarFor, type SlaPhase, shownSlaStart, slaPhase } from '../core/sla';
import { markReadTx, readAgentTicketTx } from '../core/agent-ticket';
import { type TicketFacts, ticketFactsOf } from '../core/ticket-facts';
import { timelineLimit } from '../core/timeline';
import { type ChannelIcon, channelIconOf } from '../channel-icon';
import { parseInput } from '../input';
import { CALM_STATUSES } from '../pref';
import { type AuthorType, CHANNEL_SOURCES, type EventKind, type Impact, INLINE_IMAGE_TYPES, type Priority, type Queue, type ScanStatus, type TicketSource, type TicketStatus, type TicketType, type Visibility } from '../pref';
import { workingMinutesBetween } from '../sla';
import { parseNumber, rejectReasonOf } from '../util';
import * as z from 'zod';
import { lineSettings, pickupDueOf } from '../core/lines';
import { wasBreached } from './agent';

// Модуль hdt, слой api: обращение глазами сотрудника (план M3, задача 6). Вынесено из agent.ts (HDT2, К21).

// --- Обращение у сотрудника (план M3, задача 6) ---

export type AgentFileView = {
  attachmentId: string;
  fileName: string;
  mime: string;
  size: number;
  scanStatus: ScanStatus;
  rejectReason: ReturnType<typeof rejectReasonOf>;
  isInternal: boolean;
  /** Чистый файл: можно открыть и скачать. */
  canOpen: boolean;
  /** Картинка или PDF: открывается в окне просмотра (UX-A-14). */
  canPreview: boolean;
};

export type AgentTimelineEntry =
  | {
      type: 'message';
      id: string;
      authorType: AuthorType;
      authorName: string | null;
      isInternal: boolean;
      /** Сообщение написано правилом автоматизации: автоматический ответ или заметка (FR-AUTO-11). */
      isAuto: boolean;
      body: string;
      createdOn: Date;
      attachments: AgentFileView[];
      isNew: boolean;
      /** Письмо клиенту об этом ответе не доставлено (решение 21 вехи M4). */
      undelivered: boolean;
      /** Вид сообщения помощника (answer, clarify, handoff, ack); у остальных null. По нему кнопка "Отметить ответ как неверный". */
      aiKind: string | null;
      /** Запись AI-сотрудника: заметка или черновик записки второй линии (веха M8b); у остальных null. */
      agentNoteKind: 'note' | 'handoff_memo' | 'code_analysis' | null;
      /** Откуда сообщение (CH-53): значок канала у сообщений из мессенджеров и чата. */
      source: TicketSource;
      /** Ответ ушёл в канал (CH-17): канал и состояние доставки; у остальных null. */
      delivery: { channel: string; status: string; error: string | null } | null;
      /** Значок канала (веха CA, CH-53): источник, канал доставки и режим на момент сообщения; у заметки null. */
      channel: ChannelIcon | null;
    }
  | { type: 'event'; id: string; kind: EventKind; payload: Record<string, unknown>; actorName: string | null; isInternal: boolean; createdOn: Date; isNew: boolean };

export type AgentTicketView = {
  ticketId: string;
  number: number;
  /** Режим: живой чат или обычный (C3): метка "Живой чат" и "Клиент печатает". */
  mode: 'async' | 'live';
  title: string;
  description: string;
  status: TicketStatus;
  type: TicketType;
  impact: Impact;
  priority: Priority;
  priorityConfirmed: boolean;
  visibility: Visibility;
  line: Queue;
  source: TicketSource;
  locale: string;
  moduleId: string | null;
  createdOn: Date;
  author: { id: string; name: string | null; email: string | null };
  /** Письмо с адреса организации без подтверждения отправителя (решение 15 вехи M4). */
  senderUnconfirmed: boolean;
  /** Автор пока гость из письма: его можно пригласить в организацию обращения (решение 13 вехи M4). */
  guestSender: { address: string } | null;
  assignee: { id: string; name: string | null } | null;
  /** Организация обращения. У служебной "Неопознанные" сведений org нет, а карточка автора-гостя есть (веха C7). */
  orgId: string;
  org: OrgSummary | null;
  sla: {
    firstResponseDueOn: Date | null;
    resolutionDueOn: Date | null;
    firstRespondedOn: Date | null;
    pausedSince: Date | null;
    phase: SlaPhase;
    minutesLeft: number | null;
    /** Отсчёт срока приоритета: подпись "раб. ч" только у рабочего времени (аудит 06.12.2026, С10). */
    clock: 'business' | '24x7';
    overdue: boolean;
    wasBreached: boolean;
    /** Первый ответ дан после срока: у обращения есть отметка нарушения первого ответа (аудит 06.12.2026, С10). */
    firstResponseLate: boolean;
  };
  context: unknown;
  /** Клиент попросил закрыть (решение 0317): баннер с кнопкой "Закрыть по просьбе клиента". */
  closeRequestedOn: Date | null;
  resolutionType: string | null;
  resolvedVersion: string | null;
  snoozedUntil: Date | null;
  /** Вернулось из отложенных, и сотрудник с ним ещё ничего не сделал (FR-AG-13). */
  snoozeReturned: boolean;
  /** Открытая передача на вторую линию (FR-LINE-06): срок "взять в работу", пока вторая линия не взялась. */
  /** Срок "взять в работу" по текущему приоритету и отметка просрочки (HDT1, Б6; решение 0552). */
  pickup: { dueOn: Date; overdue: boolean } | null;
  /** Дубль объединён с основным (решение 4 плана M3). */
  mergedInto: { number: number } | null;
  /** Прошлый визит этого сотрудника (UX-A-15): всё, что позже, отмечено как новое. */
  changedSince: Date | null;
  /** Время последней записи переписки и истории, которую видит агент: по нему ответ узнаёт об изменениях других (FR-AG-12). */
  version: string;
  /** Теги обращения в порядке постановки (FR-AUTO-13). */
  tags: Tag[];
  /** Последняя записка второй линии AI-сотрудника (веха M8b, решение 19): в окне передачи как черновик, поля не заполняет. */
  agentMemo: { body: string; createdOn: Date } | null;
  attachments: AgentFileView[];
  timeline: AgentTimelineEntry[];
  /** Сколько последних записей истории запрошено и есть ли записи раньше них. */
  shown: number;
  hasEarlier: boolean;
  /** Последнее сообщение клиента пришло из канала (веха C0, CH-11): канал ответа по умолчанию. */
  lastClientFromChannel: boolean;
  /**
   * Сведения для боковых блоков страницы (аудит удобства 06.12.2026, П3; решение 0319): из той же строки обращения,
   * без отдельного запроса. Блоки берут их вместо того, чтобы перечитывать обращение каждый в своей транзакции.
   */
  facts: TicketFacts;
};

const PREVIEW_TYPES: readonly string[] = [...INLINE_IMAGE_TYPES, 'application/pdf'];

/** Обращение по номеру (SUP-1042 или 1042) глазами сотрудника. Нет такого: null. */
export async function getAgentTicket(ctx: StaffContext, numberRaw: unknown, opts: { shown?: unknown } = {}): Promise<AgentTicketView | null> {
  const number = typeof numberRaw === 'string' ? parseNumber(numberRaw) : typeof numberRaw === 'number' ? numberRaw : null;
  if (number === null) return null;
  const shown = timelineLimit(opts.shown);
  const found = await readAgentTicketTx(ctx.actor, number, shown);
  if (!found) return null;
  const { ticket, seenOn } = found;
  const people = [ticket.authorId, ticket.assigneeId, ...found.messages.map((m) => m.authorId), ...found.events.map((e) => e.actorId)].filter(
    (id): id is string => id !== null,
  );
  const staffPublic = found.messages.filter((m) => m.authorType !== 'client' && !m.isInternal).map((m) => m.messageId);
  // Срок "взять в работу" по текущему приоритету (HDT1, Б6; ТЗ стр. 3260, решение 0552): подъём до P1 после передачи
  // сокращает срок. Считается при показе от момента передачи: строку передачи после записи не меняют (0025). Настройки
  // линий читает система (политика hdc_settings) и только при невзятой передаче на вторую линию: у прочих обращений
  // страница не тратит лишнюю транзакцию (HDT2, К18).
  const last = found.transfer;
  const openPickup = last !== null && !last.pickedUpOn && last.toLine !== 'l1' && last.toLine !== 'sales' && last.pickupDueOn !== null;
  const [names, orgs, emails, config, guests, undelivered, deliveries, settings] = await Promise.all([
    namesOf(ctx.actor, people),
    orgSummaries(ctx, [ticket.orgId]),
    verifiedEmails(ctx, [ticket.authorId]),
    loadSlaConfigForRequest(ctx.actor),
    guestSenders([ticket.authorId]),
    undeliveredMessages(
      ctx.actor,
      found.messages.filter((m) => m.authorType === 'staff' && !m.isInternal).map((m) => m.messageId),
    ),
    threadDeliveryStates(ctx.actor, staffPublic),
    openPickup ? lineSettings() : null,
  ]);
  let transferDue = last?.pickupDueOn ?? null;
  if (openPickup && settings) {
    // Календарь без рабочего времени: остаётся срок, записанный при передаче (HDT2, К15).
    try {
      transferDue = pickupDueOf({ config, settings }, ticket.priority, last.createdOn);
    } catch {
      // Срок при передаче остаётся.
    }
  }
  const guest = guests.get(ticket.authorId);
  const isNew = (at: Date) => seenOn !== null && at.getTime() > seenOn.getTime();
  // Файлы по сообщениям одним проходом, а не перебором всех файлов на каждое сообщение (П7, план UX7, решение 10).
  const filesOf = Map.groupBy(found.attachments, (a) => a.messageId);
  const fileView = (a: (typeof found.attachments)[number]): AgentFileView => ({
    attachmentId: a.attachmentId,
    fileName: a.fileName,
    mime: a.mime,
    size: a.size,
    scanStatus: a.scanStatus,
    rejectReason: a.scanStatus === 'rejected' ? rejectReasonOf(a.scanSignature) : null,
    isInternal: a.isInternal,
    canOpen: a.scanStatus === 'clean',
    canPreview: a.scanStatus === 'clean' && PREVIEW_TYPES.includes(a.mime),
  });
  const cal = calendarFor(config, ticket.priority);
  const now = new Date();
  const dueOn = ticket.firstRespondedOn ? ticket.resolutionDueOn : ticket.firstResponseDueOn;
  const settled = CALM_STATUSES.includes(ticket.status);
  const timeline: AgentTimelineEntry[] = [
    ...found.messages.map(
      (m): AgentTimelineEntry => ({
        type: 'message',
        id: m.messageId,
        authorType: m.authorType,
        authorName: m.authorId ? (names.get(m.authorId) ?? null) : null,
        isInternal: m.isInternal,
        isAuto: m.isAuto,
        body: m.body,
        createdOn: m.createdOn,
        attachments: (filesOf.get(m.messageId) ?? []).map(fileView),
        isNew: isNew(m.createdOn),
        undelivered: undelivered.has(m.messageId),
        aiKind: m.aiKind,
        agentNoteKind: m.agentNoteKind,
        source: m.source,
        delivery: deliveries.get(m.messageId) ?? null,
        channel: channelIconOf({ ...m, delivery: deliveries.get(m.messageId) ?? null }, found.modeChanges, ticket.mode),
      }),
    ),
    ...found.events
      // Событие действия правила в истории не показывается: о срабатывании говорит одна запись "Правило ..." (FR-AUTO-09).
      .filter((e) => e.kind === 'rule' || (e.payload as Record<string, unknown> | null)?.byRule !== true)
      .map(
        (e): AgentTimelineEntry => ({
          type: 'event',
          id: e.eventId,
          kind: e.kind,
          payload: (e.payload ?? {}) as Record<string, unknown>,
          actorName: e.actorId ? (names.get(e.actorId) ?? null) : null,
          isInternal: e.isInternal,
          createdOn: e.createdOn,
          isNew: isNew(e.createdOn),
        }),
      ),
    // Порядок задаёт база: время с микросекундами, при равном времени сообщение раньше события.
  ].sort((a, b) => (found.window.order.get(`${a.type === 'message' ? 'm' : 'e'}:${a.id}`) ?? 0) - (found.window.order.get(`${b.type === 'message' ? 'm' : 'e'}:${b.id}`) ?? 0));
  return {
    ticketId: ticket.ticketId,
    number: ticket.number,
    mode: ticket.mode,
    title: ticket.title,
    description: ticket.description,
    status: ticket.status,
    type: ticket.type,
    impact: ticket.impact,
    priority: ticket.priority,
    priorityConfirmed: ticket.priorityConfirmed,
    visibility: ticket.visibility,
    line: ticket.queue,
    source: ticket.source,
    locale: ticket.locale,
    moduleId: ticket.moduleId,
    createdOn: ticket.createdOn,
    author: { id: ticket.authorId, name: names.get(ticket.authorId) ?? null, email: emails.get(ticket.authorId) ?? guest?.address ?? null },
    orgId: ticket.orgId,
    senderUnconfirmed: ticket.senderUnconfirmed,
    guestSender: guest && ticket.orgId !== SERVICE_ORG_ID ? { address: guest.address } : null,
    assignee: ticket.assigneeId ? { id: ticket.assigneeId, name: names.get(ticket.assigneeId) ?? null } : null,
    org: orgs.get(ticket.orgId) ?? null,
    sla: {
      firstResponseDueOn: ticket.firstResponseDueOn,
      resolutionDueOn: ticket.resolutionDueOn,
      firstRespondedOn: ticket.firstRespondedOn,
      pausedSince: ticket.slaPausedOn,
      phase: settled ? 'calm' : slaPhase(dueOn, shownSlaStart(ticket), now, cal),
      minutesLeft: dueOn ? workingMinutesBetween(now, dueOn, cal) : null,
      clock: config.policies[ticket.priority].clock,
      overdue: dueOn !== null && dueOn.getTime() <= now.getTime(),
      wasBreached: wasBreached(ticket.status, ticket.firstResponseBreachedOn !== null || ticket.resolutionBreachedOn !== null, dueOn, now),
      firstResponseLate: ticket.firstRespondedOn !== null && ticket.firstResponseBreachedOn !== null,
    },
    context: ticket.context,
    closeRequestedOn: ticket.closeRequestedOn,
    resolutionType: ticket.resolutionType,
    resolvedVersion: ticket.resolvedVersion,
    snoozedUntil: ticket.snoozedUntil && ticket.snoozedUntil.getTime() > now.getTime() ? ticket.snoozedUntil : null,
    // У решённого и закрытого пометка не показывается: закрыть обращение могли клиент или система, не снимая её.
    snoozeReturned: ticket.snoozeReturnedOn !== null && ticket.status !== 'resolved' && ticket.status !== 'closed',
    mergedInto: found.mergedIntoNumber !== null ? { number: found.mergedIntoNumber } : null,
    pickup:
      found.transfer && found.transfer.toLine !== 'l1' && !found.transfer.pickedUpOn && transferDue && ticket.queue !== 'l1' && ticket.status !== 'resolved' && ticket.status !== 'closed'
        ? { dueOn: transferDue, overdue: transferDue.getTime() < now.getTime() }
        : null,
    changedSince: seenOn,
    // Последнее, что агент видит на странице: по нему ответ узнаёт об изменениях других (FR-AG-12).
    // Считается по всей истории, а не по показанной части.
    version: new Date(Math.max(ticket.createdOn.getTime(), found.window.latestOn?.getTime() ?? 0)).toISOString(),
    shown,
    hasEarlier: found.window.hasEarlier,
    lastClientFromChannel: found.lastClientSource !== null && (CHANNEL_SOURCES as readonly string[]).includes(found.lastClientSource),
    facts: ticketFactsOf(ticket),
    tags: found.tags,
    agentMemo: found.agentMemo,
    attachments: (filesOf.get(null) ?? []).map(fileView),
    timeline,
  };
}

/** Отметка "просмотрено" (UX-A-15). */
export async function markTicketRead(ctx: StaffContext, ticketId: unknown): Promise<void> {
  await markReadTx(ctx.actor, parseInput(z.uuid(), ticketId));
}
