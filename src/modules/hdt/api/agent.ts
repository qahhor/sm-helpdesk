import 'server-only';
import { findOrgIds, findUserIds, listAssignableStaff, namesOf, type OrgSummary, orgSummaries, type StaffContext, verifiedEmails } from '@/modules/hdu/api';
import { guestSenders, SERVICE_ORG_ID } from '@/modules/hdu/api/guests';
import { threadDeliveryStates, undeliveredMessages } from '@/modules/hdn/api/outbox';
import { isActiveModule, type Tag } from '@/modules/hdr/api';
import { loadSlaConfigForRequest } from '@/modules/hdr/api';
import { calendarFor, type SlaPhase, shownSlaStart, slaPhase } from '../core/sla';
import {
  deleteFilterTx,
  listFiltersTx,
  nextInQueueTx,
  type QueueAfter,
  queueCountUpToTx,
  type QueueExportRecord,
  queueExportBatchTx,
  type QueueKey,
  type QueueSearch,
  queueCountsTx,
  queueSidebarTx,
  type QueueFilter,
  queueRowsTx,
  queueRowsWithCountsTx,
  queueViewTx,
  saveQueueViewTx,
  renameFilterTx,
  type SavedFilter,
  saveFilterTx,
  THANKS_PAGE_SIZE,
  thanksRowsTx,
} from '../core/agent-queues';
import { markReadTx, readAgentTicketTx } from '../core/agent-ticket';
import { type TicketFacts, ticketFactsOf } from '../core/ticket-facts';
import { staffTextSearch } from '../core/text-search';
import { timelineLimit } from '../core/timeline';
import { type ChannelIcon, channelIconOf } from '../channel-icon';

export type { ChannelIcon } from '../channel-icon';
import { assertCanWrite, assignTx, closeOnRequestTx, setModuleTx, setPriorityTx, setStatusTx, setTypeTx, snoozeTx, takeTx } from '../core/agent-actions';
import { HdtError, isHdtError } from '../error';
import { consumeRateLimit, rateKey } from '@/modules/hdc/api';
import { RATE_RULES } from '@/modules/hdc/pref';
import { CSV_BOM, CSV_MAX_ROWS, CSV_SEPARATOR, csvCell, type CsvValue, localMinute } from '../metrics-util';
import { auditAsStaff } from '../core/metrics';
import { assignInput, closeOnRequestInput, moduleInput, numberInput, parseInput, priorityInput, queueInput, renameFilterInput, savedFilterInput, snoozeInput, statusInput, thanksInput, typeInput, nextInput, queueViewInput } from '../input';
import { METRICS_BREAKDOWN_ROLES, QUEUE_HIDEABLE_COLUMNS, type QueueHideableColumn } from '../pref';
import { type AiHandoffReason, type AuthorType, CHANNEL_SOURCES, type EventKind, type Impact, INLINE_IMAGE_TYPES, type Priority, type Queue, type ScanStatus, type TicketSource, type TicketStatus, type TicketType, type Visibility } from '../pref';
import { workingMinutesBetween } from '../sla';
import { parseNumber, parseSearch, rejectReasonOf } from '../util';
import * as z from 'zod';
import { wakeAutomation } from '@/modules/hdc/api';
import { wakeOutbox } from '@/modules/hdn/api/outbox';

// Модуль hdt, слой api: рабочее место сотрудника (план M3). Контекст сотрудника строит requireStaffActor:
// клиент и посетитель сюда не попадают. Читают все роли сотрудников, пишут все, кроме product (миграция 0021).

export const QUEUE_PAGE_SIZE = 50;

/** Срок был нарушен (решение 0318): у открытого обращения есть отметка нарушения, а текущий срок ещё не наступил. */
function wasBreached(status: TicketStatus, breachedBefore: boolean, dueOn: Date | null, now: Date): boolean {
  if (!breachedBefore || status === 'resolved' || status === 'closed') return false;
  return dueOn === null || dueOn.getTime() > now.getTime();
}

export type QueueRow = {
  number: number;
  title: string;
  status: TicketStatus;
  priority: Priority;
  orgName: string;
  assigneeId: string | null;
  assigneeName: string | null;
  line: Queue;
  dueOn: Date | null;
  slaPhase: SlaPhase;
  /** Рабочих минут до срока; у нарушенного 0. */
  minutesLeft: number | null;
  /** Отсчёт срока приоритета: подпись "раб. ч" только у рабочего времени (аудит 06.12.2026, С10). */
  slaClock: 'business' | '24x7';
  /** Срок наступил (аудит 06.12.2026, С1): ночью до срока в начале дня рабочих минут тоже 0, но срок не нарушен. */
  overdue: boolean;
  snoozedUntil: Date | null;
  /** Вернулось из отложенных, и сотрудник с ним ещё ничего не сделал (FR-AG-13). */
  snoozeReturned: boolean;
  clientWaitingSince: Date | null;
  /** Причина передачи помощником: показывается в очереди "После AI" (FR-AG-19). */
  aiHandoffReason: AiHandoffReason | null;
  /** Клиент попросил закрыть (решение 0317): пометка в строке очереди. */
  closeRequested: boolean;
  /** Канал обращения (план U2, шаг U2-11а): подпись "организация · канал" под темой. */
  source: TicketSource;
  /**
   * Срок уже был нарушен, а текущий ещё не наступил (аудит 06.12.2026, С3, решение 0318): после понижения приоритета
   * значок пишет "срок был нарушен" рядом с новым сроком, как его считают отчёт и очередь "Срок нарушен".
   */
  wasBreached: boolean;
  /** Теги обращения в порядке постановки (FR-AUTO-13). Клиенту не показываются нигде. */
  tags: Tag[];
};

/** Строка поиска: номер и текст как у клиента, плюс организации по названию и ИНН и авторы по имени и адресу. */
async function searchOf(ctx: StaffContext, q: string | undefined): Promise<(QueueSearch & { truncated: boolean }) | 'too_short' | undefined> {
  if (!q) return undefined;
  const parsed = parseSearch(q);
  // Текст короче трёх знаков не ищется (аудит 23.11.2026, находка P9): ни по обращениям, ни по организациям и людям.
  if (parsed.tooShort) return 'too_short';
  // Текст ищет Typesense (план W6, задача 5): опечатки, свёртка письменности, переписка и заметки. Не ответил: прежний путь.
  const [orgIds, authorIds, found] = parsed.text
    ? await Promise.all([findOrgIds(ctx, parsed.text), findUserIds(ctx, parsed.text), staffTextSearch(ctx.actor, parsed.text)])
    : [[], [], null];
  return { number: parsed.number, text: parsed.text, ...(found ? { textIds: found.ids } : {}), orgIds, authorIds, truncated: found?.truncated ?? false };
}

/**
 * Ключ листания из адреса (план HDT1, М4): "значение_ticketId", значение "-" значит "значения сортировки нет" (срок
 * или ожидание клиента пусты, такие строки идут последними). Вид ключа уже проверила схема входа.
 */
function afterOf(cursor: string | undefined): QueueAfter | undefined {
  if (!cursor) return undefined;
  const [key, ticketId] = cursor.split('_') as [string, string | undefined];
  return ticketId ? { key: key === '-' ? null : key, ticketId } : undefined;
}

const cursorOf = (row: { sortKey: string | null; ticketId: string }) => `${row.sortKey ?? '-'}_${row.ticketId}`;

/**
 * Отбор очереди из входа: исполнитель "me" берётся из актора, а не из адреса; "none" значит без исполнителя.
 * Организация сужает видимое сотруднику под RLS (план UX8, решение 4): права и идентичность по-прежнему из актора.
 */
function queueFilterOf(ctx: StaffContext, data: { priority?: QueueFilter['priority']; status?: QueueFilter['status']; assignee?: string; channel?: QueueFilter['source']; org?: string }): QueueFilter {
  return {
    ...(data.priority ? { priority: data.priority } : {}),
    ...(data.status ? { status: data.status } : {}),
    ...(data.assignee ? { assigneeId: data.assignee === 'me' ? ctx.actor.userId : data.assignee === 'none' ? null : data.assignee } : {}),
    ...(data.channel ? { source: data.channel } : {}),
    ...(data.org ? { orgId: data.org } : {}),
  };
}

export type QueueList = {
  items: QueueRow[];
  hasMore: boolean;
  nextCursor: string | null;
  searchTooShort: boolean;
  searchTruncated: boolean;
  /** Число обращений по статусам в пределах очереди и отбора без статуса (карточки статусов); null, если не просили. */
  statusCounts: Partial<Record<TicketStatus, number>> | null;
};

/**
 * Очередь (FR-AG-01), по умолчанию по ближайшему сроку; поиск (FR-AG-10); отбор по приоритету, статусу, исполнителю и
 * каналу (UX-A-09, решение 0303); по 50 строк. statusCounts: счётчики статусов той же транзакцией.
 */
export async function listQueue(ctx: StaffContext, input: unknown, options: { statusCounts?: boolean } = {}): Promise<QueueList> {
  const data = parseInput(queueInput, input ?? {});
  const search = await searchOf(ctx, data.q);
  if (search === 'too_short') return { items: [], hasMore: false, nextCursor: null, searchTooShort: true, searchTruncated: false, statusCounts: null };
  // Ключ листания у всех сортировок (решение 0040, пункт 5; план HDT1, М4): значение сортировки и ticket_id
  // последней строки. Далёкая страница по ключу стоит столько же, сколько первая; номер страницы остаётся для ссылок.
  const after = afterOf(data.after);
  const query = {
    queue: data.queue,
    sort: data.sort,
    search,
    tagId: data.tag,
    filter: queueFilterOf(ctx, data),
    withTags: true,
    offset: (data.page - 1) * QUEUE_PAGE_SIZE,
    limit: QUEUE_PAGE_SIZE + 1,
    ...(after ? { after } : {}),
  };
  const { rows, statusCounts } = options.statusCounts ? await queueRowsWithCountsTx(ctx.actor, query) : { rows: await queueRowsTx(ctx.actor, query), statusCounts: null };
  const page = rows.slice(0, QUEUE_PAGE_SIZE);
  const last = page.at(-1);
  const [config, orgs, names] = await Promise.all([
    loadSlaConfigForRequest(ctx.actor),
    orgSummaries(ctx, page.map((row) => row.orgId)),
    namesOf(ctx.actor, page.map((row) => row.assigneeId).filter((id): id is string => id !== null)),
  ]);
  const now = new Date();
  return {
    items: page.map((row) => {
      const cal = calendarFor(config, row.priority);
      return {
        number: row.number,
        title: row.title,
        status: row.status,
        priority: row.priority,
        orgName: orgs.get(row.orgId)?.name ?? '',
        assigneeId: row.assigneeId,
        assigneeName: row.assigneeId ? (names.get(row.assigneeId) ?? null) : null,
        line: row.queue,
        dueOn: row.dueOn,
        slaPhase: row.status === 'waiting_customer' || row.status === 'resolved' || row.status === 'closed' ? 'calm' : slaPhase(row.dueOn, shownSlaStart(row), now, cal),
        minutesLeft: row.dueOn ? workingMinutesBetween(now, row.dueOn, cal) : null,
        slaClock: config.policies[row.priority].clock,
        overdue: row.dueOn !== null && row.dueOn.getTime() <= now.getTime(),
        snoozedUntil: row.snoozedUntil && row.snoozedUntil.getTime() > now.getTime() ? row.snoozedUntil : null,
        snoozeReturned: row.snoozeReturnedOn !== null && row.status !== 'resolved' && row.status !== 'closed',
        clientWaitingSince: row.clientWaitingSince,
        aiHandoffReason: row.aiHandoffReason,
        closeRequested: row.closeRequestedOn !== null,
        source: row.source,
        wasBreached: wasBreached(row.status, row.breachedBefore, row.dueOn, now),
        tags: row.tags,
      };
    }),
    hasMore: rows.length > QUEUE_PAGE_SIZE,
    nextCursor: rows.length > QUEUE_PAGE_SIZE && last ? cursorOf(last) : null,
    searchTooShort: false,
    // Typesense нашёл больше 250: показаны лучшие совпадения (решение 4).
    searchTruncated: search?.truncated ?? false,
    statusCounts,
  };
}

export function queueCounts(ctx: StaffContext): Promise<Record<QueueKey, number | null>> {
  return queueCountsTx(ctx.actor);
}

/** Боковая панель страницы очередей одной транзакцией: счётчики, фильтры, число "Неопознанных". */
export function queueSidebar(ctx: StaffContext): Promise<{ counts: Record<QueueKey, number | null>; filters: SavedFilter[]; unidentified: number }> {
  return queueSidebarTx(ctx.actor);
}

export function listFilters(ctx: StaffContext): Promise<SavedFilter[]> {
  return listFiltersTx(ctx.actor);
}

export async function saveFilter(ctx: StaffContext, input: unknown): Promise<string> {
  const data = parseInput(savedFilterInput, input);
  return saveFilterTx(ctx.actor, data);
}

/** Переименовать свой список (план UX8, решение 4): { filterId, name }. Чужой и несуществующий: not_found. */
export async function renameFilter(ctx: StaffContext, input: unknown): Promise<void> {
  await renameFilterTx(ctx.actor, parseInput(renameFilterInput, input));
}

export async function deleteFilter(ctx: StaffContext, filterId: unknown): Promise<void> {
  await deleteFilterTx(ctx.actor, parseInput(z.uuid(), filterId));
}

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
  const [names, orgs, emails, config, guests, undelivered, deliveries] = await Promise.all([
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
  ]);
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
  const settled = ticket.status === 'waiting_customer' || ticket.status === 'resolved' || ticket.status === 'closed';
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
      found.transfer && found.transfer.toLine !== 'l1' && !found.transfer.pickedUpOn && found.transfer.pickupDueOn && ticket.queue !== 'l1'
        ? { dueOn: found.transfer.pickupDueOn, overdue: found.transfer.pickupDueOn.getTime() < now.getTime() }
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

// --- Действия сотрудника (план M3, задача 7) ---

/** "Взять себе" (FR-AG-02). Уже взял другой: already_taken с его именем. */
export async function takeTicket(ctx: StaffContext, number: unknown): Promise<void> {
  const parsed = parseInput(numberInput, number);
  try {
    await takeTx(ctx.actor, parsed, ctx.user.name);
    await wakeAutomation();
  } catch (error) {
    if (isHdtError(error) && error.code === 'already_taken' && error.holderId) {
      const name = (await namesOf(ctx.actor, [error.holderId])).get(error.holderId);
      throw new HdtError('already_taken', { holderId: error.holderId, holderName: name });
    }
    throw error;
  }
}

/** Назначить коллегу или снять исполнителя (FR-AG-02). Исполнитель только из сотрудников, которые ведут обращения. */
export async function assignTicket(ctx: StaffContext, input: unknown): Promise<void> {
  assertCanWrite(ctx.actor);
  const data = parseInput(assignInput, input);
  const seen = data.seenVersion ? new Date(data.seenVersion) : undefined;
  if (data.assigneeId === null) return assignTx(ctx.actor, data.number, null, seen);
  const assignee = (await listAssignableStaff(ctx)).find((s) => s.userId === data.assigneeId);
  if (!assignee) throw new HdtError('invalid_input');
  await assignTx(ctx.actor, data.number, { id: assignee.userId, name: assignee.name, role: assignee.role }, seen);
}

/**
 * Действие выполняет макрос (план M8, задача 6): проверки, история и журнал те же, что у ручного действия, но событие
 * предметной области помечается как порождённое правилом, и правила на него не срабатывают (FR-AUTO-07). Признак
 * задаёт только серверный код макроса: из ввода страницы он не читается.
 */
export type StaffActionOptions = { byMacro?: boolean };

/** Статус по таблице 7.2; "Решено" с итогом (FR-AG-09). */
export async function setStatus(ctx: StaffContext, input: unknown, opts: StaffActionOptions = {}): Promise<void> {
  assertCanWrite(ctx.actor);
  const data = parseInput(statusInput, input);
  await setStatusTx(ctx.actor, data.number, data.to, {
    resolution: data.resolution,
    version: data.version,
    seen: data.seenVersion ? new Date(data.seenVersion) : undefined,
    byRule: opts.byMacro === true,
  });
  await wakeOutbox();
  await wakeAutomation();
}

/** Закрыть по просьбе клиента (решение 0317): разрешённые переходы до "Закрыто" с итогом "Вопрос снят клиентом". */
export async function closeOnRequest(ctx: StaffContext, input: unknown): Promise<void> {
  assertCanWrite(ctx.actor);
  const data = parseInput(closeOnRequestInput, input);
  await closeOnRequestTx(ctx.actor, data.number, data.seenVersion ? new Date(data.seenVersion) : undefined);
  await wakeOutbox();
  await wakeAutomation();
}

/** Приоритет с причиной (FR-SLA-03). Пустая причина: reason_required. */
export async function setPriority(ctx: StaffContext, input: unknown, opts: StaffActionOptions = {}): Promise<void> {
  assertCanWrite(ctx.actor);
  const data = parseInput(priorityInput, input);
  // Причина обязательна при смене приоритета; подтверждение того же приоритета идёт без неё (аудит 06.12.2026, Р-4).
  // Текущий приоритет знает только транзакция: проверка в setPriorityTx.
  await setPriorityTx(ctx.actor, data.number, data.priority, data.reason, data.seenVersion ? new Date(data.seenVersion) : undefined, { byRule: opts.byMacro === true });
  await wakeAutomation();
}

export async function setTicketType(ctx: StaffContext, input: unknown): Promise<void> {
  assertCanWrite(ctx.actor);
  const data = parseInput(typeInput, input);
  await setTypeTx(ctx.actor, data.number, data.type, data.seenVersion ? new Date(data.seenVersion) : undefined);
}

/** Модуль из справочника; отключённый и неизвестный отклоняются. */
export async function setTicketModule(ctx: StaffContext, input: unknown): Promise<void> {
  assertCanWrite(ctx.actor);
  const data = parseInput(moduleInput, input);
  if (data.moduleId && !(await isActiveModule(ctx.actor, data.moduleId))) throw new HdtError('invalid_input');
  await setModuleTx(ctx.actor, data.number, data.moduleId, data.seenVersion ? new Date(data.seenVersion) : undefined);
}

/** Отложить до момента в будущем, не дальше года (FR-AG-13, UX-A-11); null снимает. */
export async function snoozeTicket(ctx: StaffContext, input: unknown): Promise<void> {
  assertCanWrite(ctx.actor);
  const data = parseInput(snoozeInput, input);
  await snoozeTx(ctx.actor, data.number, data.until, data.seenVersion ? new Date(data.seenVersion) : undefined);
}

export type { SavedFilter } from '../core/agent-queues';
export { QUEUE_KEYS, QUEUE_SORTS, queueKeysFor, type QueueKey, type QueueSort } from '../core/agent-queue-keys';
export { defaultQueueSort, hasQueueFilters, QUEUE_FILTERS, SAVED_QUERY_KEYS, savedQueueHref, queueActionHref, queueHref, queueReturnHref, queueTicketHref, readQueueLocation, triageTicketHref, searchAllHref, ticketQueueLocation, type QueueFilters, type QueueLocation, type QueueTarget } from '../queue-href';

// --- Благодарности, не открывшие обращение (FR-TK-14; план M3, задача 13) ---

export type ThanksRow = { number: number; orgName: string; body: string; createdOn: Date };

/** Список "Не открыли обращение": благодарности на решённые обращения, новые первыми. */
export async function listThanks(ctx: StaffContext, input: unknown): Promise<{ items: ThanksRow[]; hasMore: boolean }> {
  const page = parseInput(thanksInput, input ?? {}).page;
  const rows = await thanksRowsTx(ctx.actor, page);
  const shown = rows.slice(0, THANKS_PAGE_SIZE);
  const orgs = await orgSummaries(ctx, [...new Set(shown.map((row) => row.orgId))]);
  return {
    items: shown.map((row) => ({ number: row.number, orgName: orgs.get(row.orgId)?.name ?? '', body: row.body, createdOn: row.createdOn })),
    hasMore: rows.length > THANKS_PAGE_SIZE,
  };
}

// --- Следующее обращение очереди (FR-AG-17, UX-A-04; план M3, задача 14) ---

/**
 * Следующее обращение той же очереди и сортировки после afterNumber, по ключу текущего, без смещения и без 200 строк
 * (план HDT1, М4). Если текущего в очереди уже нет (ответ увёл его из "Новых"), берётся первое другое. Нет: null.
 */
export async function nextInQueue(ctx: StaffContext, input: unknown): Promise<number | null> {
  const data = parseInput(nextInput, input);
  // Строка короче предела поиска не фильтрует: переход идёт по очереди без поиска, а не останавливается молча
  // на текущем обращении после "Отправить и к следующему" (решение 0255).
  const found = await searchOf(ctx, data.q);
  const search = found === 'too_short' ? undefined : found;
  const after = afterOf(data.after);
  return nextInQueueTx(ctx.actor, {
    queue: data.queue,
    sort: data.sort,
    search,
    tagId: data.tag,
    filter: queueFilterOf(ctx, data),
    afterNumber: data.afterNumber,
    ...(after ? { after } : {}),
  });
}

// --- Выгрузка очереди в CSV и выбор столбцов (MR12, решение 0509; правило интерфейса 5 ТЗ) ---

export type QueueView = { hidden: QueueHideableColumn[] };

/** Скрытые столбцы своей очереди. Чужой вид не читается: политика RLS пускает только к своей строке. */
export async function getQueueView(ctx: StaffContext): Promise<QueueView> {
  const stored = await queueViewTx(ctx.actor);
  return { hidden: QUEUE_HIDEABLE_COLUMNS.filter((column) => stored.includes(column)) };
}

export async function saveQueueView(ctx: StaffContext, input: unknown): Promise<void> {
  const data = parseInput(queueViewInput, input ?? {});
  await saveQueueViewTx(ctx.actor, data.hidden);
}

/**
 * Столбцы файла: ключи, заголовки на языке сотрудника подставляет обработчик адреса. Темы обращения нет (решение 16):
 * в ней бывает текст клиента. Скрытый в очереди столбец не попадает и в файл.
 */
const EXPORT_QUEUE_COLUMNS = ['number', 'priority', 'status', 'sla', 'assignee', 'org', 'channel', 'line', 'created'] as const;
export type QueueExportColumn = (typeof EXPORT_QUEUE_COLUMNS)[number];

export type QueueExport = { queue: QueueKey; columns: QueueExportColumn[]; rows: CsvValue[][]; truncated: boolean };

/** Выгружают те же роли, что показатели (решение 16): Customer Care, продукт, администратор и руководители линий. */
export function canExportQueue(ctx: StaffContext): boolean {
  return ctx?.actor?.type === 'staff' && ((METRICS_BREAKDOWN_ROLES as readonly string[]).includes(ctx.actor.staffRole) || ctx.isLead === true);
}

/** Строк в одной пачке выгрузки: одна короткая транзакция и один запрос имён на пачку (план HDT1, М2). */
const EXPORT_BATCH_ROWS = 1000;

/**
 * Выгрузка, готовая к записи (план HDT1, М2): столбцы, усечение и число строк известны до первой строки файла,
 * строки читаются пачками по ключу листания, когда их просит поток ответа. batches можно пройти один раз.
 */
export type QueueExportStream = { queue: QueueKey; columns: QueueExportColumn[]; truncated: boolean; rows: number; batches: () => AsyncGenerator<CsvValue[][]> };

/**
 * Очередь в CSV (MR12, решение 0509): те же условия и права RLS, что у экрана, все строки до CSV_MAX_ROWS (поиск по
 * тексту до 250 лучших совпадений, как на экране). Не больше 20 выгрузок в час на сотрудника, каждая в журнале аудита.
 * Статус, приоритет, канал и линия кодами, как в выгрузке показателей; время в часовом поясе календаря сроков.
 * Поток (план HDT1, М2): узкий запрос без темы пачками по EXPORT_BATCH_ROWS после ключа (значение сортировки и
 * ticket_id), каждая пачка своей транзакцией, имена организаций и исполнителей пачками и только ещё не известные.
 * Память не растёт с размером выгрузки. batchSize и maxRows задают только тесты; вход сотрудника их не меняет.
 */
export async function openQueueExport(ctx: StaffContext, input: unknown, opts: { now?: Date; batchSize?: number; maxRows?: number } = {}): Promise<QueueExportStream> {
  if (!canExportQueue(ctx)) throw new HdtError('forbidden');
  const data = parseInput(queueInput, input ?? {});
  const limit = await consumeRateLimit(rateKey('queue-export:user', ctx.actor.userId), RATE_RULES.queueExportPerUser, opts.now ?? new Date());
  if (!limit.allowed) throw new HdtError('rate_limited', { retryAfterSec: limit.retryAfterSec });
  const batchSize = Math.max(1, opts.batchSize ?? EXPORT_BATCH_ROWS);
  const maxRows = Math.max(1, opts.maxRows ?? CSV_MAX_ROWS);
  const hidden = (await getQueueView(ctx)).hidden as readonly string[];
  const columns = EXPORT_QUEUE_COLUMNS.filter((column) => !hidden.includes(column));
  const search = await searchOf(ctx, data.q);
  const scope = search === 'too_short' ? null : { queue: data.queue, sort: data.sort, search, tagId: data.tag, filter: queueFilterOf(ctx, data) };
  // Сколько строк будет, до первой строки файла: строка об усечении идёт первой. Подсчёт не дальше предела + 1.
  const found = scope ? await queueCountUpToTx(ctx.actor, scope, maxRows + 1) : 0;
  const truncated = found > maxRows;
  const total = Math.min(found, maxRows);
  const zone = (await loadSlaConfigForRequest(ctx.actor)).calendar.timeZone;
  await auditAsStaff(ctx.actor, { action: 'queue.exported', objectType: 'queue', diff: { queue: data.queue, rows: total, truncated, filtered: Boolean(data.q || data.tag || data.priority || data.status || data.assignee || data.channel || data.org) } });
  const orgNames = new Map<string, string>();
  const staffNames = new Map<string, string>();
  const cell = (row: QueueExportRecord, column: QueueExportColumn): CsvValue => {
    switch (column) {
      case 'number': return row.number;
      case 'priority': return row.priority;
      case 'status': return row.status;
      case 'sla': return localMinute(row.dueOn, zone);
      case 'assignee': return row.assigneeId ? (staffNames.get(row.assigneeId) ?? '') : '';
      case 'org': return orgNames.get(row.orgId) ?? '';
      case 'channel': return row.source;
      case 'line': return row.queue;
      case 'created': return localMinute(row.createdOn, zone);
    }
  };
  async function* batches(): AsyncGenerator<CsvValue[][]> {
    if (!scope) return;
    let after: QueueAfter | undefined;
    let left = total;
    while (left > 0) {
      const take = Math.min(batchSize, left);
      const records = await queueExportBatchTx(ctx.actor, { ...scope, limit: take, ...(after ? { after } : {}) });
      if (records.length === 0) return;
      left -= records.length;
      // Имена пачкой и только те, которых ещё нет: у выгрузки в 50 тысяч строк организации и исполнители повторяются.
      const newOrgs = [...new Set(records.map((row) => row.orgId))].filter((id) => !orgNames.has(id));
      const newStaff = [...new Set(records.map((row) => row.assigneeId).filter((id): id is string => id !== null && !staffNames.has(id)))];
      const [orgs, names] = await Promise.all([
        newOrgs.length > 0 ? orgSummaries(ctx, newOrgs) : new Map<string, OrgSummary>(),
        newStaff.length > 0 ? namesOf(ctx.actor, newStaff) : new Map<string, string>(),
      ]);
      for (const id of newOrgs) orgNames.set(id, orgs.get(id)?.name ?? '');
      for (const id of newStaff) staffNames.set(id, names.get(id) ?? '');
      yield records.map((row) => columns.map((column) => cell(row, column)));
      if (records.length < take) return;
      const last = records.at(-1)!;
      after = { key: last.sortKey, ticketId: last.ticketId };
    }
  }
  return { queue: data.queue, columns, truncated, rows: total, batches };
}

/** Вся выгрузка строками в памяти: для проверок и небольших списков. Файл ответа пишет queueCsvStream. */
export async function exportQueue(ctx: StaffContext, input: unknown, now: Date = new Date()): Promise<QueueExport> {
  const out = await openQueueExport(ctx, input, { now });
  const rows: CsvValue[][] = [];
  for await (const batch of out.batches()) rows.push(...batch);
  return { queue: out.queue, columns: out.columns, rows, truncated: out.truncated };
}

/**
 * Файл CSV потоком (план HDT1, М2): те же байты, что buildCsv (метка порядка байтов, точка с запятой, CRLF после
 * каждой строки, строка об усечении первой), но пачка за пачкой: следующая читается, когда сотрудник забрал прошлую.
 * Сотрудник прервал загрузку: чтение пачек останавливается.
 */
export function queueCsvStream(header: readonly string[], batches: AsyncGenerator<readonly (readonly CsvValue[])[]>, opts: { notice?: string } = {}): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const line = (row: readonly CsvValue[]) => `${row.map(csvCell).join(CSV_SEPARATOR)}\r\n`;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(`${CSV_BOM}${opts.notice ? `${csvCell(opts.notice)}\r\n` : ''}${line(header)}`));
    },
    async pull(controller) {
      const next = await batches.next();
      if (next.done) return controller.close();
      controller.enqueue(encoder.encode(next.value.map(line).join('')));
    },
    async cancel() {
      await batches.return(undefined);
    },
  });
}
