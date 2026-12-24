import 'server-only';
import { withActor } from '@/db/with-actor';
import { type ClientContext, clientChatEnabled, namesOf, otherOrganizationActors } from '@/modules/hdu/api';
import { consumeRateLimit, rateKey, recordTicketSignature, wakeAutomation } from '@/modules/hdc/api';
import { RATE_RULES } from '@/modules/hdc/pref';
import { isActiveModule, loadSlaConfigForRequest } from '@/modules/hdr/api';
import { refreshSlaAfterClient } from './api/jobs';
import { assistantOnClientReply, startAssistant } from './api/ai';
import { thanksOnClientReply } from './api/ai-messages';
import { canRequestClose, confirmTx, rateTx, reopenDays, reopenTx, replyTx, requestCloseTx, unwatchTx, visibilityTx, watchTx } from './core/actions';
import { clientTicketId, createTicketTx, listTicketRows, readTicket, ticketExists } from './core/tickets';
import { returnChatToLive } from './core/chat';
import { sentWithKeyTx } from './core/client-key';
import { recheckLiveAssignee } from './api/availability';
import { HdtError } from './error';
import { createTicketInput, listTicketsInput, modeBContext, numberInput, parseInput, rateInput, reopenInput, replyInput, visibilityInput, widgetTicketInput } from './input';
import type { TicketContext } from './schema';
import type { AiPayload, AiState } from './pref';

/** Страница обращения показывает "Думает" не дольше 70 секунд (план M5b, решение 23). */
const AI_THINKING_MS = 70_000;
import {
  ALLOWED_FILES,
  type AuthorType,
  type CsatReason,
  type EventKind,
  INLINE_IMAGE_TYPES,
  MAX_FILES_PER_MESSAGE,
  type RejectReason,
  type ScanStatus,
  TICKET_PAGE_SIZE,
  TICKET_STATUSES,
  type TicketStatus,
  type TicketType,
  type Impact,
  type Priority,
  type Visibility,
  UNSOLVED_RESOLUTIONS,
} from './pref';
import { timelineLimit } from './core/timeline';
import { parseNumber, parseSearch, rejectReasonOf, titleFromDescription } from './util';
import { markTicketNoticesRead } from '@/modules/hdn/api/notifications';
import { wakeOutbox } from '@/modules/hdn/api/outbox';

// Загрузка файлов (задача 5): ссылки в карантин и завершение загрузки.
export { completeStaffUpload, completeUpload, handleUploadRequest, presignStaffUpload, presignUpload } from './api/uploads';
// Обращение от имени клиента (план M3, задача 12).
export { createTicketForClient, listNewTicketAssignees } from './api/staff-create';
// Объединение дублей и массовые действия (план M3, задача 11).
export { bulkAction, type BulkResult, mergeTicket } from './api/bulk';
// Передача между линиями (план M3, задача 9).
export { returnToL1, transferSales, transferToL2 } from './api/lines';
export { csatLinkNumber, rateByLink, type RateByLinkResult, rateByTelegram, type RateByTelegramResult } from './api/csat-link';
export { answerNps, canReviewNps, exportNps, getNpsMetrics, NPS_DETRACTORS_LIMIT, NPS_REPORT, NPS_REVIEW_MAX, NPS_ROW_CAP, type NpsAnswerView, type NpsExport, type NpsMetrics, npsPrompt, npsSurveyEnabled, orgNps, postponeNps, saveNpsReview, saveNpsSurvey } from './api/nps';
export { canReviewQa, getQaForm, getQaMetrics, QA_COMMENT_MAX, QA_CRITERIA, QA_REPLIES_MAX, type QaForm, type QaMetrics, type QaReviewView, saveQaReview } from './api/qa';
export { CLIENT_ATTENTION_LIMIT, type ClientAttentionRow, type ClientHealth, clientsAttention, competitorWords, noticeClientAttention, orgHealth, saveCompetitorWords } from './api/client-health';
export { breachPercent, CLIENT_FLAGS, CLIENT_HEALTH_DAYS, CLIENT_HEALTH_NPS_DAYS, CLIENT_SPIKE_DAYS, CLIENT_THRESHOLDS, COMPETITOR_WORD_MAX, COMPETITOR_WORDS_MAX, type ClientFlag } from './client-health';
// Ответ, заметка, черновик и присутствие сотрудника (план M3, задача 8).
export { type ChangeSummary, listPresence, loadDraft, messageOriginals, postStaffMessage, type PresenceEntry, saveDraft, syncPresence, touchPresence } from './api/agent-messages';
// Черновик ответа из опубликованного решения, без модели (веха CMP1-1, часть А; решение 0350).
export { type ReplyDraftSource, replyDraftSource } from './api/reply-draft';
export { REPLY_DRAFT_MAX_LINES, type ReplyDraftTexts, replyDraftText } from './reply-draft';
// Скачивание вложений (задача 8).
export { attachmentRedirect, attachmentResponse, DOWNLOAD_LINK_TTL_SEC, handleAttachmentRequest, staffAttachmentRedirect } from './api/attachments';
// Проверка и обход вложений для фонового процесса (задачи 6 и 7): только актор system.
export { applyGuestMerges, type MinuteResult, needsSlaRefresh, refreshTicketSla, scanAttachment, sweepAttachments, ticketsMinute } from './api/jobs';
// Теги на обращении (план M8, задача 1).
export { addTicketTag, removeTicketTag, tagUsage } from './api/tags';
export { ORG_MODULES_HINT_DAYS, ORG_PULSE_DAYS, type OrgTicketPulse, type OrgTicketSummary, orgTicketModules, orgTicketPulse, orgTicketSummary } from './api/org-summary';
export {
  BREAKDOWN_PAGE,
  type Breakdown,
  type BreakdownItem,
  buildCsv,
  canReviewCsat,
  canSeeBreakdown,
  canSeePilot,
  type ChannelRow,
  CSAT_REVIEW_MAX,
  CSV_MAX_ROWS,
  exportFileName,
  exportMetrics,
  openMetricsExport,
  getMetrics,
  getMetricsBreakdown,
  getSlaBreakdown,
  getPickupBreakdown,
  type PickupBreakdown,
  ORG_SLA_DAYS,
  type OrgSlaSummary,
  orgSlaSummary,
  type SlaShare,
  type SlaBreakdown,
  type SlaBreakdownItem,
  type LineRow,
  type LowRating,
  LOW_RATINGS_LIMIT,
  METRICS_MAX_DAYS,
  METRICS_PRESETS,
  METRICS_REPORTS,
  METRICS_ROW_CAP,
  type MetricsExport,
  type MetricsReport,
  type MetricsView,
  isPilotOrg,
  type PilotRow,
  type PilotSummary,
  pilotSummary,
  resolutionTarget,
  type SlaByCategory,
  slaByCategory,
  saveCsatReview,
  saveResolutionTarget,
  setPilotOrg,
  splitMinutes,
  TICKET_CHANNELS,
  type TicketChannel,
} from './api/metrics';
export { templateValuesOf } from './template-values';
export {
  type PickupMinutes,
  readPickup,
  readSalesSla,
  readTimings,
  readWaitGame,
  savePickup,
  saveSalesSla,
  saveTimings,
  saveWaitGame,
  type Timings,
  TIMINGS_DEFAULT,
  type WaitGame,
} from './api/timings';
export { canExportStaffKpi, canSeeStaffKpi, exportStaffKpi, getStaffKpi, KPI_MIN_SAMPLE, type KpiScope, STAFF_KPI_COLUMNS, STAFF_KPI_REPORT, type StaffKpiItem, type StaffKpiView } from './api/staff-kpi';
export { previewSla, saveSlaSettings, type SlaPreview } from './api/sla-settings';
export {
  bindTicket,
  inviteSender,
  listUnidentified,
  markNotClient,
  markSpam,
  type UnidentifiedItem,
  unidentifiedCount,
} from './api/unidentified';
export {
  nextInQueue,
  listThanks,
  type ThanksRow,
  deleteFilter,
  listFilters,
  renameFilter,
  assignTicket,
  type ChannelIcon,
  listQueue,
  QUEUE_KEYS,
  queueKeysFor,
  QUEUE_PAGE_SIZE,
  QUEUE_SORTS,
  defaultQueueSort,
  queueHref,
  queueActionHref,
  queueReturnHref,
  queueTicketHref,
  triageTicketHref,
  readQueueLocation,
  searchAllHref,
  ticketQueueLocation,
  hasQueueFilters,
  QUEUE_FILTERS,
  SAVED_QUERY_KEYS,
  savedQueueHref,
  type QueueFilters,
  type QueueList,
  type QueueLocation,
  type QueueTarget,
  type QueueKey,
  queueCount,
  queueCounts,
  queueSidebar,
  type QueueRow,
  type QueueSort,
  type SavedFilter,
  saveFilter,
  setPriority,
  setStatus,
  closeOnRequest,
  setTicketModule,
  setTicketType,
  snoozeTicket,
  takeTicket,
} from './api/agent';
export { type AgentFileView, type AgentTimelineEntry, type AgentTicketView, getAgentTicket, markTicketRead } from './api/agent-ticket-view';
export { type QueueView, getQueueView, saveQueueView, type QueueExportColumn, type QueueExport, canExportQueue, type QueueExportStream, openQueueExport, exportQueue, queueCsvStream } from './api/queue-export';
export { SWEEP_BATCH, WAIT_GAME_DEFAULT, WAIT_GAME_SECONDS_MAX, WAIT_GAME_SECONDS_MIN, RESOLUTION_TARGET_MIN } from './pref';
// Расчёт момента "отложить до" для формы рабочего места (UX-A-11).
export { type SnoozePreset, snoozeTarget, zonedToDate } from './sla';

// Модуль hdt (обращения), слой api: точки входа для страниц, обработчиков и других модулей.
// Каждая функция принимает проверенный контекст клиента и разбирает вход схемой (ТЗ 9.4, правило 7).

export { HDT_ERROR_CODES, type HdtErrorCode, HdtError, isHdtError } from './error';
export { clientScanLabel, earlierLink, formatNumber, parseNumber } from './util';
// Значения для форм и фильтров кабинета: страницы берут модуль только через api.
export {
  allowedStaffTransitions,
  canHandleLine,
  canWriteTickets,
  CHANNEL_SOURCES,
  CSAT_REASONS,
  DEVELOPMENT_ROLES,
  IMPACTS,
  isDevelopmentRole,
  INTAKE_CHANNELS,
  MAX_FILES_PER_MESSAGE,
  PILOT_METRICS,
  PRIORITIES,
  PRIORITY_BY_IMPACT,
  QUEUE_HIDEABLE_COLUMNS,
  type QueueHideableColumn,
  RESOLUTION_TYPES,
  SALES_SLA_DEFAULT_MIN,
  STAFF_RESOLUTION_TYPES,
  TICKET_SOURCES,
  TICKET_STATUSES,
  TICKET_TYPES,
  TIMELINE_PAGE,
  TRANSFER_REASONS,
  TRANSFERABLE_STATUSES,
  VISIBILITIES,
} from './pref';
export type { AiPayload, AiState, CsatReason, Impact, Priority, ResolutionType, ScanStatus, TicketSource, TicketStatus, TicketType, Visibility } from './pref';
/** Расширения разрешённых файлов (FR-TK-13) для поля выбора файла. */
export const ALLOWED_FILE_EXTENSIONS: readonly string[] = Object.keys(ALLOWED_FILES);

/**
 * Достаточно актора клиента: так операции клиента вызывают и страницы портала (сессия), и виджет (токен виджета,
 * план M6). Организация и автор всегда из актора.
 */
type ClientActorContext = Pick<ClientContext, 'actor'>;

/**
 * Параметры, которые задаёт только сервер, а не тело запроса. knownProblemId: "Меня это тоже затронуло" (FR-KP-08),
 * привязка к проблеме пишется до постановки помощника, чтобы задача первой линии уже видела её.
 */
type ServerTicketOptions = { knownProblemId?: string };

/**
 * Новое обращение клиента (FR-TK-01..05). Организация и автор из контекста, поля организации во входе
 * отбрасываются. Не больше 10 обращений в час на пользователя (раздел 14.5).
 */
export async function createTicket(ctx: ClientActorContext, input: unknown, opts: ServerTicketOptions = {}): Promise<{ number: number; ticketId: string }> {
  const data = parseInput(createTicketInput, input);
  await beforeClientTicket(ctx, data);
  // Режим B виджета (план M6, задача 8; решения 11 и 12): форма открыта из загрузчика. Источник widget_web и контекст
  // из подсказок; платформы нет, её знает только проверенный токен. Признак влияет только на показатели.
  const { widget, context: rawContext, ...fields } = data;
  const context: TicketContext | null = widget ? modeBContext(rawContext) : null;
  const hasContext = context !== null && Object.keys(context).length > 0;
  const { number, ticketId } = await createTicketTx(ctx.actor, {
    ...fields,
    title: data.title ?? titleFromDescription(data.description),
    attachmentIds: [...new Set(data.attachmentIds)],
    ...(widget && { source: 'widget_web' as const, context: hasContext ? context : null }),
  });
  // У режима B, как в панели виджета, сигнатура из кода и текста ошибки (решение 0055).
  await afterClientTicket(ctx, ticketId, data, hasContext ? { errorCode: context.errorCode, errorText: context.errorText } : null, opts);
  return { number, ticketId };
}

/** Проверки до создания обращения клиентом, общие для портала и виджета: число файлов, модуль, предел в час. */
async function beforeClientTicket(ctx: ClientActorContext, data: { attachmentIds: string[]; moduleId?: string | null }): Promise<void> {
  if (new Set(data.attachmentIds).size > MAX_FILES_PER_MESSAGE) throw new HdtError('too_many_files');
  if (data.moduleId && !(await isActiveModule(ctx.actor, data.moduleId))) throw new HdtError('invalid_input');
  const limit = await consumeRateLimit(rateKey('ticket-create:user', ctx.actor.userId), RATE_RULES.ticketCreatePerUser);
  if (!limit.allowed) throw new HdtError('rate_limited', { retryAfterSec: limit.retryAfterSec });
}

/**
 * Цепочка после фиксации обращения клиента, общая для портала и виджета (HDT2, К22): сроки, сигнатура, помощник,
 * письмо и правила. Сигнатуру ошибки (план M5, задача 8) считает сервер от имени системы до разбора правил, клиент её
 * не задаёт; её сбой обращение не отменяет. Помощник первой линии (план M5b, решение 4) от имени системы. Письмо с
 * номером уже в очереди (FR-NT-09): отправка будится после фиксации, событие для правил тоже записано.
 */
async function afterClientTicket(
  ctx: ClientActorContext,
  ticketId: string,
  data: { description: string; moduleId?: string | null },
  errorContext: { errorCode?: string; errorText?: string } | null,
  opts: ServerTicketOptions,
): Promise<void> {
  await refreshSlaAfterClient(ticketId);
  await recordTicketSignature({
    ticketId,
    orgId: ctx.actor.orgId,
    authorId: ctx.actor.userId,
    description: data.description,
    context: errorContext,
    moduleId: data.moduleId ?? null,
    ...(opts.knownProblemId ? { knownProblemId: opts.knownProblemId } : {}),
  });
  await startAssistant({ ticketId, orgId: ctx.actor.orgId });
  await wakeOutbox();
  await wakeAutomation();
}

/**
 * Обращение из виджета (план M6, задача 5; решения 10, 11 и 12). Та же операция, что на портале: проверка модуля,
 * предел 10 обращений в час на пользователя, сроки, сигнатура, письмо и правила. Источник по платформе проверенного
 * токена: web даёт widget_web, android и ios widget_mobile. Платформа в контексте тоже из токена, а не из подсказок.
 * Сигнатура считается по коду и тексту ошибки контекста (решение 0055), модуль в неё не входит (решение 10).
 */
export async function createWidgetTicket(ctx: ClientActorContext, input: unknown, opts: ServerTicketOptions & { platform: 'web' | 'android' | 'ios' }): Promise<{ number: number; ticketId: string }> {
  const data = parseInput(widgetTicketInput, input);
  await beforeClientTicket(ctx, data);
  const context: TicketContext = { ...stripUndefined(data.context), platform: opts.platform };
  const { number, ticketId } = await createTicketTx(ctx.actor, {
    description: data.description,
    title: titleFromDescription(data.description),
    type: data.type,
    impact: data.impact,
    visibility: data.visibility,
    moduleId: data.moduleId,
    attachmentIds: [...new Set(data.attachmentIds)],
    locale: data.locale,
    source: opts.platform === 'web' ? 'widget_web' : 'widget_mobile',
    context,
  });
  await afterClientTicket(ctx, ticketId, data, { errorCode: context.errorCode, errorText: context.errorText }, opts);
  return { number, ticketId };
}

const stripUndefined = <T extends Record<string, unknown>>(value: T): Partial<T> =>
  Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>;

// --- Список и страница (FR-TK-06, FR-TK-07, FR-TK-17) ---

export type TicketRow = { number: number; title: string; status: TicketStatus; type: TicketType; visibility: Visibility; isMine: boolean; modifiedOn: Date };

const encodeCursor = (row: { modifiedOnText: string; ticketId: string }) => Buffer.from(JSON.stringify([row.modifiedOnText, row.ticketId])).toString('base64url');

function decodeCursor(cursor: string): { modifiedOn: string; ticketId: string } {
  try {
    const [modifiedOn, ticketId] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as [unknown, unknown];
    // Время изменения текстом базы: 2026-11-21 10:12:30.123456+00.
    if (typeof modifiedOn !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,6})?[+-]\d{2}(:\d{2})?$/.test(modifiedOn)) throw new Error('cursor');
    if (typeof ticketId !== 'string' || !/^[0-9a-f-]{36}$/.test(ticketId)) throw new Error('cursor');
    return { modifiedOn, ticketId };
  } catch {
    throw new HdtError('invalid_input');
  }
}

/**
 * Обращения клиента: организации (видимые ему) или только свои, с фильтром по статусу и типу и поиском по
 * номеру или тексту темы и описания. По 20 строк, новые изменения первыми, курсор на следующую страницу.
 */
export async function listTickets(ctx: ClientActorContext, input: unknown): Promise<{ items: TicketRow[]; nextCursor: string | null; searchTooShort: boolean; searchLimited: boolean; searchBasic?: boolean }> {
  const data = parseInput(listTicketsInput, input);
  const search = data.q !== undefined ? parseSearch(data.q) : { tooShort: false };
  // Текст короче трёх знаков не ищется: список пуст, страница просит уточнить запрос (аудит 23.11.2026, находка P9).
  if (search.tooShort) return { items: [], nextCursor: null, searchTooShort: true, searchLimited: false };
  // Поиск по тексту идёт по общему индексу: время ответа зависит от совпадений во всей базе. Предел частоты не даёт
  // перебирать шаблоны ради замера времени (решение 0041, пункт 9). Список без поиска и поиск по номеру не считаются.
  if (search.text && !(await searchAllowed(ctx.actor))) return { items: [], nextCursor: null, searchTooShort: false, searchLimited: true };
  const { rows, basic } = await listTicketRows(ctx.actor, {
    mineOnly: data.scope === 'mine',
    // «Ваш ход» объединяет статусы до листания по курсору. Правило то же, что в карточке.
    statuses: data.status === 'client_turn' ? TICKET_STATUSES.filter((s) => turnOf(s) === 'client') : data.status ? [data.status] : undefined,
    type: data.type,
    // Цифры без приставки ищутся и в тексте: "500" это и номер обращения, и код ошибки в описании.
    number: search.number,
    text: search.text,
    after: data.cursor ? decodeCursor(data.cursor) : undefined,
  });
  const page = rows.slice(0, TICKET_PAGE_SIZE);
  const last = page.at(-1);
  return {
    items: page.map((row) => ({
      number: row.number,
      title: row.title,
      status: row.status,
      type: row.type,
      visibility: row.visibility,
      isMine: row.authorId === ctx.actor.userId,
      modifiedOn: row.modifiedOn,
    })),
    nextCursor: rows.length > TICKET_PAGE_SIZE && last ? encodeCursor(last) : null,
    searchTooShort: false,
    searchLimited: false,
    ...(basic ? { searchBasic: true } : {}),
  };
}

/** Учитывает поиск по тексту на пользователя и на организацию. Оба счётчика считают каждую попытку. */
async function searchAllowed(actor: ClientContext['actor']): Promise<boolean> {
  const [user, org] = await Promise.all([
    consumeRateLimit(rateKey('ticket-search:user', actor.userId), RATE_RULES.ticketSearchPerUser),
    consumeRateLimit(rateKey('ticket-search:org', actor.orgId), RATE_RULES.ticketSearchPerOrg),
  ]);
  return user.allowed && org.allowed;
}

export type AttachmentView = {
  attachmentId: string;
  fileName: string;
  mime: string;
  size: number;
  scanStatus: ScanStatus;
  /** Почему файл не принят, если это можно назвать клиенту (решение 0027, пункт 20). */
  rejectReason: RejectReason | null;
  isImage: boolean;
  /** PDF: открывается во встроенном просмотрщике браузера (CR-8, решение 0525). */
  isPdf: boolean;
  isMine: boolean;
};
/** isAuto: автоматический ответ правила автоматизации (FR-AUTO-11): страница помечает его подписью. */
export type MessageView = {
  messageId: string;
  authorType: AuthorType;
  authorName: string | null;
  isMine: boolean;
  isAuto: boolean;
  /** Сообщение рассылки по известной проблеме (веха M5c, решение 19): страница помечает его подписью. */
  isProblemUpdate: boolean;
  body: string;
  createdOn: Date;
  attachments: AttachmentView[];
  /** Ссылки сообщения AI-помощника (план M5b, решение 9): есть только у author_type = ai. */
  aiPayload: AiPayload | null;
};
export type EventView = { kind: EventKind; actorType: AuthorType; payload: Record<string, unknown>; createdOn: Date };
/** continueIn: автор может продолжить своё незакрытое обращение в Telegram или WhatsApp (CR-12, решение 0526). */
export type TicketActions = { reply: boolean; confirm: boolean; reopen: boolean; rate: boolean; changeVisibility: boolean; watch: boolean; requestClose: boolean; continueIn: boolean };
export type TicketView = {
  number: number;
  /** Начало подписки после последней строки клиентской ленты, с микросекундами PostgreSQL. */
  liveSince: string;
  /** Обращение начато в онлайн-чате (C3): страница показывает полосу состояния чата и "печатает". */
  chat: boolean;
  /** Режим: живой диалог или обычный (C3, CH-36). */
  mode: 'async' | 'live';
  title: string;
  description: string;
  status: TicketStatus;
  type: TicketType;
  impact: Impact;
  priority: Priority;
  visibility: Visibility;
  createdOn: Date;
  closedOn: Date | null;
  author: { id: string; name: string | null };
  isMine: boolean;
  watching: boolean;
  relatedNumber: number | null;
  /** Обращение объединено с основным (решение 4 плана M3): номер, только если основное видно клиенту. */
  mergedInto: { number: number } | null;
  merged: boolean;
  /** Обращение завёл сотрудник по звонку клиента (FR-AG-08). */
  createdByStaff: boolean;
  csat: { score: number; reason: CsatReason | null; comment: string | null } | null;
  closeRequested: boolean;
  attachments: AttachmentView[];
  messages: MessageView[];
  events: EventView[];
  /** Сколько последних записей истории запрошено и есть ли записи раньше них. */
  shown: number;
  hasEarlier: boolean;
  turn: 'client' | 'support' | 'none';
  /**
   * Срок, который поддержка обещает клиенту сейчас (FR-SLA-08): первый ответ или решение. На ходу клиента пусто. late:
   * срок уже прошёл, клиенту показывается текст без прошедшего времени (аудит 06.12.2026, С2; решение 0281).
   */
  nextReply: { kind: 'first_response' | 'resolution'; at: Date; timeZone: string; late: boolean } | null;
  can: TicketActions;
  /** Помощник ведёт обращение (план M5b): active, handed_off, resolved_by_ai или none. */
  aiState: AiState;
  /** Тез готовит первый ответ (решение 23): помощник включён, ответа ещё нет, с создания меньше 70 секунд. */
  aiThinking: boolean;
  /** Часовой пояс календаря поддержки: срок в сообщении о передаче показывается в нём. */
  timeZone: string;
};

/** Срок следующего ответа для клиента: до первого ответа сам первый ответ, после него срок решения. */
function nextReplyOf(
  ticket: { status: TicketStatus; firstRespondedOn: Date | null; firstResponseDueOn: Date | null; resolutionDueOn: Date | null },
  timeZone: string,
  now: Date = new Date(),
): TicketView['nextReply'] {
  if (turnOf(ticket.status) !== 'support') return null;
  const kind = ticket.firstRespondedOn ? 'resolution' : 'first_response';
  const at = kind === 'first_response' ? ticket.firstResponseDueOn : ticket.resolutionDueOn;
  return at ? { kind, at, timeZone, late: at.getTime() <= now.getTime() } : null;
}

/**
 * Обращение по номеру в другой организации пользователя (UX-C-06): ссылка из письма могла вести туда, а активна
 * другая организация. Проверка идёт от имени пользователя в той организации, под её политиками RLS: подсказка
 * появляется, только если после переключения обращение ему будет видно. Иначе пусто, как "не найдено".
 */
export async function findTicketInOtherOrganizations(ctx: ClientContext, numberRaw: unknown): Promise<{ orgId: string; orgName: string } | null> {
  const number = typeof numberRaw === 'string' ? parseNumber(numberRaw) : null;
  if (number === null) return null;
  // Только наличие: страница другой организации здесь не нужна, сообщения и файлы не читаются.
  for (const other of await otherOrganizationActors(ctx))
    if (await ticketExists(other.actor, number)) return { orgId: other.orgId, orgName: other.name };
  return null;
}

/**
 * Есть ли что показать по адресу страницы обращения (решение 0306): обращение видно в активной организации или в
 * другой организации пользователя (UX-C-06). Раскладка страницы спрашивает это выше границы загрузки, чтобы "не
 * найдено" пришло с кодом 404. Номер из адреса в кодировке URL: испорченная последовательность %XX даёт false. Только
 * наличие под политиками RLS, сообщения и файлы не читаются.
 */
export async function ticketPageExists(ctx: ClientContext, numberRaw: unknown): Promise<boolean> {
  if (typeof numberRaw !== 'string') return false;
  let raw: string;
  try {
    raw = decodeURIComponent(numberRaw);
  } catch {
    return false;
  }
  const number = parseNumber(raw);
  if (number === null) return false;
  if (await ticketExists(ctx.actor, number)) return true;
  return (await findTicketInOtherOrganizations(ctx, raw)) !== null;
}

export { reopenDays };

/** Чей ход (FR-TK-17, UX-C-05): клиента, когда ждём его ответа или подтверждения решения. */
export function turnOf(status: TicketStatus): TicketView['turn'] {
  if (status === 'waiting_customer' || status === 'resolved') return 'client';
  return status === 'closed' ? 'none' : 'support';
}

/** Можно ли ещё открыть закрытое обращение заново. */
export const withinReopen = (closedOn: Date | null, days: number, now: Date = new Date()) =>
  closedOn !== null && now.getTime() - closedOn.getTime() <= days * 86_400_000;

/** Страница обращения по номеру (SUP-1042 или 1042). Чужое, невидимое и несуществующее: пусто, без различия. */
/**
 * Клиент открыл своё обращение (страница портала, виджет Smartup Web, приложение Smartup): его уведомления об этом
 * обращении прочитаны (план HDN1, часть Б). Чужое или несуществующее обращение: 0, ничего не меняется.
 */
export async function markClientTicketNoticesRead(ctx: ClientActorContext, numberRaw: unknown): Promise<number> {
  const number = typeof numberRaw === 'string' ? parseNumber(numberRaw) : typeof numberRaw === 'number' && Number.isSafeInteger(numberRaw) && numberRaw > 0 ? numberRaw : null;
  if (number === null) return 0;
  const ticketId = await clientTicketId(ctx.actor, number);
  return ticketId ? markTicketNoticesRead(ctx.actor, ticketId) : 0;
}

export async function getTicket(ctx: ClientActorContext, numberRaw: unknown, opts: { shown?: unknown } = {}): Promise<TicketView | null> {
  const number = typeof numberRaw === 'string' ? parseNumber(numberRaw) : typeof numberRaw === 'number' ? numberRaw : null;
  if (number === null) return null;
  const shown = timelineLimit(opts.shown);
  const found = await readTicket(ctx.actor, number, shown);
  if (!found) return null;
  const { ticket } = found;
  // Имена только людей клиента: ответ сотрудника подписан "Поддержка Smartup", имя сотрудника клиенту не уходит (FR-LINE-07).
  const clientAuthors = found.messages.filter((m) => m.authorType === 'client' && m.authorId !== null).map((m) => m.authorId as string);
  // Имена, срок переоткрытия, пояс календаря и признак чата друг от друга не зависят: параллельно (аудит удобства
  // 06.12.2026, П9; решение 0319). Раньше шли друг за другом.
  // Обращение из чата показывается чатом (полоса, ответ без перезагрузки), только пока чат включён организации
  // (решение 0304): иначе это обычное обращение с обычной формой ответа.
  const [names, days, slaConfig, chatEnabled] = await Promise.all([
    namesOf(ctx.actor, [ticket.authorId, ...clientAuthors]),
    reopenDays(),
    loadSlaConfigForRequest(ctx.actor),
    ticket.source === 'chat' ? clientChatEnabled(ctx.actor) : false,
  ]);
  const me = ctx.actor.userId;
  // Файлы по сообщениям одним проходом, а не перебором всех файлов на каждое сообщение (П7, план UX7, решение 10).
  const filesOf = Map.groupBy(found.attachments, (a) => a.messageId);
  const fileView = (a: (typeof found.attachments)[number]): AttachmentView => ({
    attachmentId: a.attachmentId,
    fileName: a.fileName,
    mime: a.mime,
    size: a.size,
    scanStatus: a.scanStatus,
    rejectReason: a.scanStatus === 'rejected' ? rejectReasonOf(a.scanSignature) : null,
    isImage: INLINE_IMAGE_TYPES.includes(a.mime),
    isPdf: a.mime === 'application/pdf',
    isMine: a.uploaderId === me,
  });
  const isMine = ticket.authorId === me;
  const timeZone = slaConfig.calendar.timeZone;
  const chat = ticket.source === 'chat' && chatEnabled;
  return {
    number: ticket.number,
    liveSince: found.liveSince,
    chat,
    mode: ticket.mode,
    title: ticket.title,
    description: ticket.description,
    status: ticket.status,
    type: ticket.type,
    impact: ticket.impact,
    priority: ticket.priority,
    visibility: ticket.visibility,
    createdOn: ticket.createdOn,
    closedOn: ticket.closedOn,
    author: { id: ticket.authorId, name: names.get(ticket.authorId) ?? null },
    isMine,
    watching: found.watching,
    relatedNumber: found.relatedNumber,
    mergedInto: found.mergedIntoNumber !== null ? { number: found.mergedIntoNumber } : null,
    merged: ticket.mergedIntoId !== null,
    createdByStaff: ticket.source === 'staff',
    csat: ticket.csatScore !== null ? { score: ticket.csatScore, reason: ticket.csatReason, comment: ticket.csatComment } : null,
    // Просьба закрыть стоит (решение 0317): страница показывает пометку вместо кнопки.
    closeRequested: ticket.closeRequestedOn !== null,
    attachments: (filesOf.get(null) ?? []).map(fileView),
    messages: found.messages.map((m) => ({
      messageId: m.messageId,
      authorType: m.authorType,
      authorName: m.authorType === 'client' && m.authorId ? (names.get(m.authorId) ?? null) : null,
      isMine: m.authorId === me,
      isAuto: m.isAuto,
      isProblemUpdate: m.broadcastId !== null,
      body: m.body,
      createdOn: m.createdOn,
      attachments: (filesOf.get(m.messageId) ?? []).map(fileView),
      // Вызов модели клиенту не показывается (HDA2, К4).
      aiPayload: m.authorType === 'ai' ? withoutRunId(m.aiPayload) : null,
    })),
    events: found.events.map((e) => ({ kind: e.kind, actorType: e.actorType, payload: e.payload, createdOn: e.createdOn })),
    shown,
    hasEarlier: found.hasEarlier,
    turn: turnOf(ticket.status),
    // Часовой пояс календаря поддержки: срок показывается в нём, а не в поясе сервера.
    nextReply: turnOf(ticket.status) === 'support' ? nextReplyOf(ticket, timeZone) : null,
    aiState: ticket.aiState,
    aiThinking: ticket.aiState === 'active' && ticket.status === 'new' && !found.messages.some((m) => m.authorType === 'ai') && Date.now() - ticket.createdOn.getTime() < AI_THINKING_MS,
    timeZone,
    can: {
      reply: ticket.status !== 'closed',
      // Решение 0026, пункт 21: подтверждают автор и администратор клиента, открыть снова может любой, кто видит,
      // оценивает только автор.
      confirm: ticket.status === 'resolved' && (isMine || ctx.actor.orgRole === 'client_admin'),
      reopen: ticket.mergedIntoId === null && (ticket.status === 'resolved' || (ticket.status === 'closed' && withinReopen(ticket.closedOn, days))),
      // Закрытое по просьбе клиента (итог withdrawn) не оценивается: оценивать нечего (решение 0317). Дубль тоже
      // (FR-TK-11; план HDT1, Б4): клиент оценивает основное.
      rate: ticket.status === 'closed' && ticket.csatScore === null && isMine && !UNSOLVED_RESOLUTIONS.includes(ticket.resolutionType ?? '') && ticket.mergedIntoId === null,
      requestClose: canRequestClose(ticket, ctx.actor),
      changeVisibility: isMine || ctx.actor.orgRole === 'client_admin',
      watch: ticket.visibility === 'org' && !isMine,
      continueIn: isMine && ticket.status !== 'closed' && ticket.mergedIntoId === null,
    },
  };
}

// --- Действия клиента (FR-TK-08..12). Отказ: HdtError с кодом из error.ts. ---

/** Ответ на портале с файлами (FR-TK-08). Не больше 60 ответов в час на пользователя. */
export async function replyToTicket(ctx: ClientActorContext, input: unknown): Promise<void> {
  const data = parseInput(replyInput, input);
  const ids = [...new Set(data.attachmentIds)];
  if (ids.length > MAX_FILES_PER_MESSAGE) throw new HdtError('too_many_files');
  // Повтор уже записанного ответа с тем же ключом клиента узнаётся до предела частоты: он его не расходует и не
  // получает "слишком часто" (решение 0277, пункт 3; проверка C7, С4). Автор ключа только из актора.
  if (data.clientKey) {
    const key = data.clientKey;
    if (await withActor(ctx.actor, (tx) => sentWithKeyTx(tx, ctx.actor.userId, key))) return;
  }
  const limit = await consumeRateLimit(rateKey('ticket-reply:user', ctx.actor.userId), RATE_RULES.ticketReplyPerUser);
  if (!limit.allowed) throw new HdtError('rate_limited', { retryAfterSec: limit.retryAfterSec });
  // Ключ клиента (C7, поток Д): ответ из виджета, повторённый после сбоя, второго сообщения не пишет.
  const reply = await replyTx(ctx.actor, data.number, data.body, ids, data.clientKey ? { clientKey: data.clientKey } : {});
  if (reply.duplicate) return;
  const ticketId = reply.ticketId;
  // Ответ в обращении из чата (страница чата в портале или виджете): клиент вернулся в чат, режим снова живой (C3, CH-40).
  // Чат организации выключен (решение 0304): ответ остаётся ответом в обычном обращении, живой режим не возвращается.
  if ((await clientChatEnabled(ctx.actor)) && (await returnChatToLive({ type: 'system', job: 'chat.mode' }, ticketId)))
    await recheckLiveAssignee({ type: 'system', job: 'chat.mode' }, ticketId);
  await refreshSlaAfterClient(ticketId);
  // Помощник включён: отвечает снова, не больше трёх ответов на обращение (план M5b, задача 4; FR-AI-09).
  await assistantOnClientReply(ticketId);
  // Благодарность на решённое уточняется у модели, если AI-обработка организации включена (FR-TK-14, решение 24).
  await thanksOnClientReply(ticketId);
  await wakeAutomation();
}

/** Общий предел действий с обращением на пользователя (вторая проверка M2): каждое пишет событие и журнал. */
async function consumeAction(ctx: ClientActorContext): Promise<void> {
  const limit = await consumeRateLimit(rateKey('ticket-action:user', ctx.actor.userId), RATE_RULES.ticketActionPerUser);
  if (!limit.allowed) throw new HdtError('rate_limited', { retryAfterSec: limit.retryAfterSec });
}

/** "Решение подошло" (FR-TK-10). */
export async function confirmResolution(ctx: ClientActorContext, number: unknown): Promise<void> {
  const parsed = parseInput(numberInput, number);
  await consumeAction(ctx);
  await confirmTx(ctx.actor, parsed);
  await wakeAutomation();
}

/**
 * "Вопрос больше не актуален" (аудит удобства, К2; решение 0317): просьба закрыть открытое обращение, статус не
 * меняется. Необязательная причина уходит в переписку. Автор и администратор клиента, общий предел действий.
 */
export async function requestClose(ctx: ClientActorContext, input: unknown): Promise<void> {
  const data = parseInput(reopenInput, input);
  await consumeAction(ctx);
  if (await requestCloseTx(ctx.actor, data.number, data.body)) await wakeAutomation();
}

/** Открыть заново (FR-TK-12): решённое или закрытое в пределах срока из настройки. */
export async function reopenTicket(ctx: ClientActorContext, input: unknown): Promise<void> {
  const data = parseInput(reopenInput, input);
  await consumeAction(ctx);
  await refreshSlaAfterClient(await reopenTx(ctx.actor, data.number, await reopenDays(), data.body));
  await wakeAutomation();
}

/** Оценка закрытого обращения (FR-TK-11). */
export async function rateTicket(ctx: ClientActorContext, input: unknown): Promise<void> {
  const data = parseInput(rateInput, input);
  await consumeAction(ctx);
  await rateTx(ctx.actor, data.number, { score: data.score, reason: data.reason, comment: data.comment });
  await wakeAutomation();
}

/** Видимость обращения (FR-TK-04). */
export async function setTicketVisibility(ctx: ClientActorContext, input: unknown): Promise<void> {
  const data = parseInput(visibilityInput, input);
  await consumeAction(ctx);
  await visibilityTx(ctx.actor, data.number, data.visibility);
}

/** Подписка на обращение коллеги (FR-TK-09). */
export async function watchTicket(ctx: ClientActorContext, number: unknown): Promise<void> {
  const parsed = parseInput(numberInput, number);
  await consumeAction(ctx);
  await watchTx(ctx.actor, parsed);
}

export async function unwatchTicket(ctx: ClientActorContext, number: unknown): Promise<void> {
  const parsed = parseInput(numberInput, number);
  await consumeAction(ctx);
  await unwatchTx(ctx.actor, parsed);
}

// Похожие обращения на странице обращения сотрудника (волна 9, задача 2; FR-AG-05).
export { type SimilarTicket, similarTickets, similarTicketsFor } from './api/similar';
export type { TicketFacts } from './api/ticket-facts';
export { getMetricsTrend, type MetricsTrend, TREND_DAILY_MAX_DAYS, type TrendPoint } from './api/trend';
export { exportStaffKpiToHrm, previewHrmKpi, previousMonth } from './api/staff-kpi';

/** Полезная нагрузка сообщения помощника без идентификатора вызова модели (HDA2, К4): клиент его не видит. */
function withoutRunId(payload: AiPayload | null): AiPayload | null {
  if (!payload || !('runId' in payload)) return payload;
  const rest: Record<string, unknown> = { ...payload };
  delete rest.runId;
  return rest as AiPayload;
}
