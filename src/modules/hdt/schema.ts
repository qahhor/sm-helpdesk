import { sql } from 'drizzle-orm';
import { bigint, boolean, date, integer, jsonb, pgTable, primaryKey, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { FeedKind, FeedRow } from './care-prevention';
import type { CareTotals } from './care-month';
import { stampColumns } from '@/db/columns';
import type { MentionPick } from '@/lib/mentions';
import type {
  AiHandoffReason,
  AiPayload,
  AiState,
  AuthorType,
  CsatReason,
  EventKind,
  Impact,
  IntakeChannel,
  NpsChannel,
  NpsState,
  Priority,
  PresenceMode,
  TicketMode,
  AvailabilityStatus,
  Queue,
  ScanStatus,
  TicketSource,
  TicketStatus,
  TicketType,
  Visibility,
  WatcherSource,
} from './pref';

// Модуль hdt: обращения. Таблицы, ограничения, триггеры и политики RLS создаёт миграция
// drizzle/0011_hdt_tickets.sql. Здесь только описание колонок для запросов под ролью hub_app (withActor).

const moment = (name: string) => timestamp(name, { withTimezone: true });

export const teamItems = pgTable('hdt_team_items', {
  itemId: uuid('item_id').notNull().default(sql`uuidv7()`),
  ticketId: uuid('ticket_id').notNull(),
  kind: text('kind').$type<'step' | 'link' | 'split' | 'draft'>().notNull(),
  body: text('body'),
  done: boolean('done').notNull().default(false),
  relatedId: uuid('related_id'),
  messageId: uuid('message_id'),
  ...stampColumns,
}, (t) => [primaryKey({ name: 'hdt_team_items_pk', columns: [t.itemId] })]);

export const hdtRepeatReviews = pgTable('hdt_repeat_reviews', {
  reviewId: uuid('review_id').notNull().default(sql`uuidv7()`),
  ticketId: uuid('ticket_id').notNull(),
  nextId: uuid('next_id').notNull(),
  reviewerId: uuid('reviewer_id').notNull(),
  verdict: text('verdict').notNull(),
  basis: text('basis').notNull(),
  expiresOn: timestamp('expires_on', { withTimezone: true }).notNull(),
  ...stampColumns,
}, (t) => [primaryKey({ name: 'hdt_repeat_reviews_pk', columns: [t.reviewId] })]);

/** Контекст из Smartup (веха M6): экран, версия, платформа, код и текст ошибки, код модуля из подсказки виджета. */
export type TicketContext = { screen?: string; version?: string; platform?: string; errorCode?: string; errorText?: string; moduleCode?: string };

/**
 * Сроки, по которым посчитаны даты обращения (план HDR2, 0.3): первый ответ в минутах со своим режимом (у чата, перезвона
 * и продаж он свой), решение в минутах или рабочих днях, режим отсчёта приоритета.
 */
export type SlaTerms = {
  first: number;
  firstClock: 'business' | '24x7';
  resolutionMinutes: number | null;
  resolutionDays: number | null;
  clock: 'business' | '24x7';
};

export const tickets = pgTable('hdt_tickets', {
  ticketId: uuid('ticket_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  orgId: uuid('org_id').notNull(),
  number: bigint('number', { mode: 'number' })
    .notNull()
    .default(sql`nextval('hdt_tickets_number_sq')`),
  authorId: uuid('author_id').notNull(),
  type: text('type').$type<TicketType>().notNull(),
  status: text('status').$type<TicketStatus>().notNull().default('new'),
  impact: text('impact').$type<Impact>().notNull(),
  priority: text('priority').$type<Priority>().notNull(),
  priorityConfirmed: boolean('priority_confirmed').notNull().default(false),
  visibility: text('visibility').$type<Visibility>().notNull().default('org'),
  title: text('title').notNull(),
  description: text('description').notNull(),
  locale: text('locale').notNull(),
  moduleId: uuid('module_id'),
  context: jsonb('context').$type<TicketContext>(),
  errorSignature: text('error_signature'),
  source: text('source').$type<TicketSource>().notNull(),
  assigneeId: uuid('assignee_id'),
  queue: text('queue').$type<Queue>().notNull().default('l1'),
  firstResponseDueOn: moment('first_response_due_on'),
  resolutionDueOn: moment('resolution_due_on'),
  firstRespondedOn: moment('first_responded_on'),
  resolvedOn: moment('resolved_on'),
  slaPausedOn: moment('sla_paused_on'),
  slaPausedMinutes: integer('sla_paused_minutes').notNull().default(0),
  resolutionType: text('resolution_type'),
  solutionId: uuid('solution_id'),
  mergedIntoId: uuid('merged_into_id'),
  knownProblemId: uuid('known_problem_id'),
  relatedTicketId: uuid('related_ticket_id'),
  snoozedUntil: moment('snoozed_until'),
  aiState: text('ai_state').$type<AiState>().notNull().default('none'),
  aiReplyCount: smallint('ai_reply_count').notNull().default(0),
  aiHandoffReason: text('ai_handoff_reason').$type<AiHandoffReason>(),
  lastClientMessageOn: moment('last_client_message_on'),
  csatScore: smallint('csat_score'),
  csatReason: text('csat_reason').$type<CsatReason>(),
  csatComment: text('csat_comment'),
  closedOn: moment('closed_on'),
  ...stampColumns,
  // Миграция 0020 добавила колонки в конец таблицы.
  firstResponseBreachedOn: moment('first_response_breached_on'),
  resolutionBreachedOn: moment('resolution_breached_on'),
  clientWaitingSince: moment('client_waiting_since'),
  resolvedVersion: text('resolved_version'),
  // Миграция 0033 (веха M4): напоминание клиенту в "Ждём вашего ответа".
  waitingRemindedOn: moment('waiting_reminded_on'),
  // Миграция 0034 (веха M4): сообщение дежурным о P1 и напоминание о регулярном обновлении.
  oncallNotifiedOn: moment('oncall_notified_on'),
  updateRemindedOn: moment('update_reminded_on'),
  // Миграция 0035 (веха M4): письмо с домена организации от неподтверждённого адреса (FR-EM-06).
  senderUnconfirmed: boolean('sender_unconfirmed').notNull().default(false),
  // Миграция 0049 (волна 3): пометка "вернулось из отложенных".
  /** Когда обращение вернулось из отложенных (FR-AG-13). Пусто после первого действия сотрудника. */
  snoozeReturnedOn: moment('snooze_returned_on'),
  // Миграция 0056 (веха M8): момент, когда срок станет близким. Задача раз в минуту пишет событие и очищает колонку.
  /** Когда срок первого ответа станет близким. Пусто: события "срок скоро" не ждём. */
  firstResponseSoonOn: moment('first_response_soon_on'),
  /** Когда срок решения станет близким. Пусто: события "срок скоро" не ждём. */
  resolutionSoonOn: moment('resolution_soon_on'),
  // Миграция 0064 (веха M8): заметка руководителя о разборе низкой оценки (FR-MET-07). Клиенту не отдаётся:
  // запросы клиента эти три колонки не выбирают (core/tickets.ts, clientTicketColumns).
  /** Заметка о разборе оценки 1-3. Пишут Customer Care и администратор. */
  csatReviewNote: text('csat_review_note'),
  csatReviewedBy: uuid('csat_reviewed_by'),
  csatReviewedOn: moment('csat_reviewed_on'),
  // Миграция 0092 (веха M5b): момент передачи помощником сотрудникам, от него считается срок первого ответа (FR-SLA-10).
  aiHandoffOn: moment('ai_handoff_on'),
  // Миграция 0125 (веха M9): откуда пришло обращение мимо портала, если его завёл сотрудник (ТЗ 16.7). Клиенту не отдаётся.
  intakeChannel: text('intake_channel').$type<IntakeChannel>(),
  // Миграция 0137 (волна W9, задача 4; решение 0184): отметка сотрудника "ответ уже был в знаниях" с решением для
  // клиентов, опубликованным до создания обращения. Признак (г) второго числа решения ТЗ 83. Клиенту не отдаётся.
  knowledgeArticleId: uuid('knowledge_article_id'),
  knowledgeMarkedBy: uuid('knowledge_marked_by'),
  knowledgeMarkedOn: moment('knowledge_marked_on'),
  // Режим обращения (веха C3, миграция 0270): обычный или живой чат.
  mode: text('mode').$type<TicketMode>().notNull().default('async'),
  modeChangedOn: moment('mode_changed_on'),
  // Начало срока первого ответа живого чата (миграция 0272): чат назначен сотруднику в рабочее время.
  liveSlaOn: moment('live_sla_on'),
  // Привязка обращения из "Неопознанных" к организации (веха C4, миграция 0275): от неё сроки перед клиентом.
  boundOn: moment('bound_on'),
  /** Миграция 0281 (веха C6, CH-48): пропущенный звонок, от него срок перезвона. */
  callbackSlaOn: moment('callback_sla_on'),
  /** Миграция 0288 (веха C7, поток Д): ключ первого сообщения чата с устройства клиента, повтор не создаёт второго обращения. */
  clientKey: uuid('client_key'),
  /** Миграция 0303 (решение 0317): когда клиент попросил закрыть открытое обращение. Снимается сменой статуса и новым сообщением клиента. */
  closeRequestedOn: moment('close_requested_on'),
  /** Миграция 0516 (HDT1, Б2; решение 0551): с какого момента ждём клиента, от него напоминание и автозакрытие. Ставит база. */
  waitingCustomerSince: moment('waiting_customer_since'),
  /** Миграция 0606 (план HDR2, 0.3): обещанные минуты и дни. Клиенту не отдаётся. */
  slaTerms: jsonb('sla_terms').$type<SlaTerms>(),
  /** Просроченный срок "взять в работу" последней передачи (миграция 0611). */
  pickupBreachedOn: moment('pickup_breached_on'),
});

export const ticketMessages = pgTable('hdt_ticket_messages', {
  messageId: uuid('message_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  orgId: uuid('org_id').notNull(),
  ticketId: uuid('ticket_id').notNull(),
  authorId: uuid('author_id'),
  authorType: text('author_type').$type<AuthorType>().notNull(),
  body: text('body').notNull(),
  isInternal: boolean('is_internal').notNull().default(false),
  source: text('source').$type<TicketSource>().notNull().default('portal'),
  emailMessageId: text('email_message_id'),
  ...stampColumns,
  // Колонка добавлена миграцией 0029 и стоит в конце таблицы.
  isThanks: boolean('is_thanks').notNull().default(false),
  // Миграция 0058 (веха M8): сообщение написано правилом автоматизации (FR-AUTO-11).
  /** Автоматический ответ по шаблону или заметка правила. Автор такого сообщения всегда система. */
  isAuto: boolean('is_auto').notNull().default(false),
  // Миграция 0092 (веха M5b): ссылки сообщения помощника вместо текста (решение 9). Есть только у author_type = ai.
  aiPayload: jsonb('ai_payload').$type<AiPayload>(),
  // Миграция 0101 (веха M5c): сообщение рассылки по известной проблеме. Одно на обращение и рассылку.
  broadcastId: uuid('broadcast_id'),
  // Миграция 0113 (веха M8b): вид записи AI-сотрудника, только у author_type = agent (решение 19 плана M8b).
  agentNoteKind: text('agent_note_kind').$type<'note' | 'handoff_memo' | 'code_analysis'>(),
  /** Миграция 0288 (веха C7, поток Д): ключ сообщения с устройства клиента, повтор отправки не пишет второго сообщения. */
  clientKey: uuid('client_key'),
});

export const ticketEvents = pgTable('hdt_ticket_events', {
  eventId: uuid('event_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  orgId: uuid('org_id').notNull(),
  ticketId: uuid('ticket_id').notNull(),
  kind: text('kind').$type<EventKind>().notNull(),
  actorType: text('actor_type').$type<AuthorType>().notNull(),
  actorId: uuid('actor_id'),
  payload: jsonb('payload').$type<Record<string, unknown>>().notNull().default({}),
  isInternal: boolean('is_internal').notNull().default(false),
  ...stampColumns,
});

export const ticketWatchers = pgTable('hdt_ticket_watchers', {
  watcherId: uuid('watcher_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  orgId: uuid('org_id').notNull(),
  ticketId: uuid('ticket_id').notNull(),
  userId: uuid('user_id').notNull(),
  source: text('source').$type<WatcherSource>().notNull(),
  ...stampColumns,
});

export const attachments = pgTable('hdt_attachments', {
  attachmentId: uuid('attachment_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  orgId: uuid('org_id').notNull(),
  ticketId: uuid('ticket_id'),
  messageId: uuid('message_id'),
  uploaderId: uuid('uploader_id').notNull(),
  storageKey: text('storage_key').notNull(),
  fileName: text('file_name').notNull(),
  mime: text('mime').notNull(),
  size: bigint('size', { mode: 'number' }).notNull(),
  sha256: text('sha256'),
  scanStatus: text('scan_status').$type<ScanStatus>().notNull().default('pending'),
  scanSignature: text('scan_signature'),
  detectedType: text('detected_type'),
  isInternal: boolean('is_internal').notNull().default(false),
  ...stampColumns,
  // Миграция 0050 (волна 3): когда антивирус закончил проверку. По нему считается сигнал о заражённых файлах.
  scannedOn: moment('scanned_on'),
});

/**
 * Сохранённый список рабочего места: очередь, сортировка, поиск, тег и отбор очереди с организацией (решение 0303; план
 * UX8, решение 4). Старые записи без отбора, тега и организации читаются как прежде.
 */
export type SavedQuery = { queue: string; sort?: string; q?: string; tag?: string; priority?: string; status?: string; assignee?: string; channel?: string; org?: string };

export const channelLimits = pgTable('hdt_channel_limits', {
  userId: uuid('user_id').notNull(),
  source: text('source').notNull(),
  capacity: integer('capacity').notNull(),
  ...stampColumns,
}, (t) => [primaryKey({ name: 'hdt_channel_limits_pk', columns: [t.userId, t.source] })]);

export const topics = pgTable('hdt_topics', {
  topicId: uuid('topic_id').notNull().default(sql`uuidv7()`),
  ownerId: uuid('owner_id').notNull(),
  name: text('name').notNull(),
  terms: text('terms').notNull(),
  ...stampColumns,
}, (t) => [primaryKey({ name: 'hdt_topics_pk', columns: [t.topicId] })]);

export const savedFilters = pgTable('hdt_saved_filters', {
  filterId: uuid('filter_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  ownerId: uuid('owner_id').notNull(),
  name: text('name').notNull(),
  query: jsonb('query').$type<SavedQuery>().notNull(),
  isShared: boolean('is_shared').notNull().default(false),
  ...stampColumns,
  shareRole: text('share_role'),
});

/** Вид очереди сотрудника (MR12, решение 0509): скрытые столбцы таблицы и выгрузки CSV. Только своя строка. */
export const queueViews = pgTable('hdt_queue_views', {
  ownerId: uuid('owner_id').primaryKey(),
  hiddenColumns: text('hidden_columns').array().notNull().default(sql`'{}'`),
  ...stampColumns,
});

export const ticketReads = pgTable('hdt_ticket_reads', {
  ticketId: uuid('ticket_id').notNull(),
  userId: uuid('user_id').notNull(),
  /** Пусто: строку создала запись о чтении в журнале аудита, отметку "просмотрено" страница ещё не поставила. */
  seenOn: moment('seen_on'),
  ...stampColumns,
  /** Когда открытие обращения последний раз записано в журнал аудита (не чаще раза в час). Колонка добавлена миграцией 0045, в базе она последняя. */
  viewLoggedOn: moment('view_logged_on'),
});

/**
 * Ответ сотрудника до машинного перевода на язык клиента (веха CMP1-1, часть В; решение 0350). Миграция 0332. Клиент
 * получает проверенный сотрудником перевод с пометкой, оригинал видят только сотрудники.
 */
export const messageOriginals = pgTable('hdt_message_originals', {
  messageId: uuid('message_id').primaryKey(),
  orgId: uuid('org_id').notNull(),
  ticketId: uuid('ticket_id').notNull(),
  body: text('body').notNull(),
  translatedTo: text('translated_to').$type<'ru' | 'uz' | 'en'>().notNull(),
  reviewedBy: uuid('reviewed_by').notNull(),
  ...stampColumns,
});

export const replyDrafts = pgTable('hdt_reply_drafts', {
  ticketId: uuid('ticket_id').notNull(),
  userId: uuid('user_id').notNull(),
  body: text('body').notNull(),
  isInternal: boolean('is_internal').notNull().default(false),
  ...stampColumns,
  mentionPicks: jsonb('mention_picks').$type<MentionPick[]>().notNull().default([]),
});

export const ticketPresence = pgTable('hdt_ticket_presence', {
  ticketId: uuid('ticket_id').notNull(),
  userId: uuid('user_id').notNull(),
  mode: text('mode').$type<PresenceMode>().notNull(),
  expiresOn: moment('expires_on').notNull(),
  ...stampColumns,
});

/** Доступность сотрудника для онлайн-чата (веха C3, миграция 0271). */
export const agentAvailability = pgTable('hdt_agent_availability', {
  userId: uuid('user_id').primaryKey(),
  status: text('status').$type<AvailabilityStatus>().notNull().default('offline'),
  maxLiveChats: smallint('max_live_chats').notNull().default(4),
  seenOn: moment('seen_on'),
  statusChangedOn: moment('status_changed_on').notNull().defaultNow(),
  ...stampColumns,
});

export const mentions = pgTable('hdt_mentions', {
  messageId: uuid('message_id').notNull(),
  userId: uuid('user_id').notNull(),
  readOn: moment('read_on'),
  ...stampColumns,
});

export const lineTransfers = pgTable('hdt_ticket_line_transfers', {
  transferId: uuid('transfer_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  ticketId: uuid('ticket_id').notNull(),
  fromLine: text('from_line').$type<Queue>().notNull(),
  toLine: text('to_line').$type<Queue>().notNull(),
  reasonCode: text('reason_code'),
  checked: text('checked'),
  needed: text('needed'),
  explanation: text('explanation'),
  checklist: jsonb('checklist').$type<string[]>().notNull().default([]),
  /** Кто передал; у передачи правилом (reason_code = 'rule', миграция 0518) пусто. */
  byUser: uuid('by_user'),
  pickupDueOn: moment('pickup_due_on'),
  pickedUpOn: moment('picked_up_on'),
  pickedUpBy: uuid('picked_up_by'),
  ...stampColumns,
});

/** Теги на обращении (FR-AUTO-13, миграция 0055). Справочник тегов в модуле hdr; клиент строк не видит. */
export const ticketTags = pgTable('hdt_ticket_tags', {
  orgId: uuid('org_id').notNull(),
  ticketTagId: uuid('ticket_tag_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  ticketId: uuid('ticket_id').notNull(),
  tagId: uuid('tag_id').notNull(),
  /** Сотрудник, который поставил тег. Пусто: поставило правило автоматизации. */
  addedBy: uuid('added_by'),
  ...stampColumns,
});

/**
 * Опрос NPS (план SQ1, шаг SQ1-1; решение 0421; миграция 0370): одна строка на окно опроса участника организации.
 * Клиент видит и меняет только свои строки, заметку о разборе пишут Customer Care и администратор (триггер базы).
 */
export const npsResponses = pgTable('hdt_nps_responses', {
  orgId: uuid('org_id').notNull(),
  responseId: uuid('response_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  userId: uuid('user_id').notNull(),
  reviewedBy: uuid('reviewed_by'),
  state: text('state').$type<NpsState>().notNull(),
  score: smallint('score'),
  comment: text('comment'),
  channel: text('channel').$type<NpsChannel>(),
  postponeCount: smallint('postpone_count').notNull().default(0),
  postponedUntil: moment('postponed_until'),
  answeredOn: moment('answered_on'),
  reviewNote: text('review_note'),
  reviewedOn: moment('reviewed_on'),
  ...stampColumns,
});

// Миграция 0374 (план SQ1, шаг SQ1-5; решение 0425): проверка ответов сотрудника по чек-листу.
export const qaReviews = pgTable('hdt_qa_reviews', {
  reviewId: uuid('review_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  ticketId: uuid('ticket_id').notNull(),
  agentId: uuid('agent_id').notNull(),
  reviewerId: uuid('reviewer_id').notNull(),
  understood: smallint('understood').notNull(),
  correct: smallint('correct').notNull(),
  clarity: smallint('clarity').notNull(),
  tone: smallint('tone').notNull(),
  process: smallint('process').notNull(),
  critical: boolean('critical').notNull().default(false),
  score: smallint('score').notNull(),
  comment: text('comment'),
  ...stampColumns,
});

export const careFeeds = pgTable('hdt_care_feeds', {
  feedId: uuid('feed_id').primaryKey().default(sql`uuidv7()`),
  feedKind: text('feed_kind').$type<FeedKind>().notNull(),
  snapshotOn: date('snapshot_on').notNull(),
  revision: integer('revision').notNull(),
  source: text('source').notNull(),
  digest: text('digest').notNull(),
  records: jsonb('records').$type<FeedRow[]>().notNull(),
  importId: uuid('import_id'),
  approvedBy: uuid('approved_by').notNull(),
  reason: text('reason'),
  ...stampColumns,
});

export const careCalendar = pgTable('hdt_care_calendar', {
  calendarId: uuid('calendar_id').primaryKey().default(sql`uuidv7()`),
  orgId: uuid('org_id').notNull(),
  dueOn: date('due_on').notNull(),
  daysBefore: integer('days_before').notNull(),
  recipientId: uuid('recipient_id').notNull(),
  ...stampColumns,
});

export const careImports = pgTable('hdt_care_imports', {
  importId: uuid('import_id').primaryKey().default(sql`uuidv7()`),
  period: date('period').notNull(),
  revision: integer('revision').notNull(),
  source: text('source').notNull(),
  asOf: date('as_of').notNull(),
  digest: text('digest').notNull(),
  controls: jsonb('controls').$type<Record<string,number>>().notNull(),
  totals: jsonb('totals').$type<CareTotals>().notNull(),
  approvedBy: uuid('approved_by').notNull(),
  reason: text('reason'),
  ...stampColumns,
});

export const careOutcomes = pgTable('hdt_care_outcomes', {
  orgId: uuid('org_id').notNull(),
  outcomeId: uuid('outcome_id').primaryKey().default(sql`uuidv7()`),
  importId: uuid('import_id').notNull(),
  payerRef: text('payer_ref').notNull(),
  paidOpen: text('paid_open').notNull(),
  paidClose: text('paid_close').notNull(),
  reasonCode: text('reason_code'),
  dueOn: date('due_on'),
  renewal: text('renewal'),
  ...stampColumns,
});

/** Ушедшие плательщики за версию месяца, включая записи без связи с Hub. */
export const careLosses = pgTable('hdt_care_losses', {
  lossId: uuid('loss_id').primaryKey().default(sql`uuidv7()`),
  importId: uuid('import_id').notNull(),
  payerRef: text('payer_ref').notNull(),
  payerKey: text('payer_key').notNull(),
  hubScope: text('hub_scope').notNull(),
  reasonCode: text('reason_code').notNull(),
  dueOn: date('due_on'),
  renewal: text('renewal'),
  ...stampColumns,
});

/** Работа Customer Care по одному эпизоду риска (RET1). */
export const careCases = pgTable('hdt_care_cases', {
  orgId: uuid('org_id').notNull(),
  caseId: uuid('case_id').primaryKey().default(sql`uuidv7()`),
  previousCaseId: uuid('previous_case_id'),
  ownerId: uuid('owner_id'),
  category: text('category'),
  status: text('status').notNull(),
  detectedOn: moment('detected_on').notNull(),
  contactDueOn: moment('contact_due_on').notNull(),
  contactedOn: moment('contacted_on'),
  nextDueOn: moment('next_due_on'),
  escalationOn: moment('escalation_on'),
  reportedOn: moment('reported_on'),
  closedOn: moment('closed_on'),
  reasonCode: text('reason_code'),
  outcomeCode: text('outcome_code'),
  version: integer('version').notNull(),
  ...stampColumns,
});

/** Основания дела без текста обращения (RET1). */
export const careSignals = pgTable('hdt_care_signals', {
  orgId: uuid('org_id').notNull(),
  signalId: uuid('signal_id').primaryKey().default(sql`uuidv7()`),
  caseId: uuid('case_id').notNull(),
  signalKind: text('signal_kind').notNull(),
  evidenceKey: text('evidence_key').notNull(),
  detectedOn: moment('detected_on').notNull(),
  clearedOn: moment('cleared_on'),
  stats: jsonb('stats').notNull(),
  ...stampColumns,
});

/** История действий по делу (RET1). */
export const careEvents = pgTable('hdt_care_events', {
  orgId: uuid('org_id').notNull(),
  eventId: uuid('event_id').primaryKey().default(sql`uuidv7()`),
  caseId: uuid('case_id').notNull(),
  actorId: uuid('actor_id'),
  eventKind: text('event_kind').notNull(),
  eventOn: moment('event_on').notNull(),
  commandId: uuid('command_id').notNull(),
  payloadHash: text('payload_hash').notNull(),
  channel: text('channel'),
  note: text('note'),
  ticketId: uuid('ticket_id'),
  details: jsonb('details').notNull(),
  ...stampColumns,
});

/** Отправленные напоминания по срокам дела (RET1). */
export const careReminders = pgTable('hdt_care_reminders', {
  orgId: uuid('org_id').notNull(),
  reminderId: uuid('reminder_id').primaryKey().default(sql`uuidv7()`),
  caseId: uuid('case_id').notNull(),
  recipientId: uuid('recipient_id').notNull(),
  reminderKind: text('reminder_kind').notNull(),
  dueOn: moment('due_on').notNull(),
  sentOn: moment('sent_on').notNull(),
  ...stampColumns,
});

/** Кампании обзвона (CC1). */
export const campaigns = pgTable('hdt_campaigns', {
  campaignId: uuid('campaign_id').primaryKey().default(sql`uuidv7()`),
  name: text('name').notNull(),
  goal: text('goal').notNull(),
  status: text('status').notNull(),
  version: integer('version').notNull(),
  dueOn: moment('due_on').notNull(),
  rules: jsonb('rules').notNull(),
  ...stampColumns,
});

/** Части списков и задания учебного анализа CC1. */
export const contactJobs = pgTable('hdt_contact_jobs', {
  itemId: uuid('item_id').primaryKey().default(sql`uuidv7()`),
  jobId: uuid('job_id').notNull(),
  part: integer('part').notNull(),
  ownerId: uuid('owner_id').notNull(),
  kind: text('kind').notNull(),
  status: text('status').notNull(),
  total: integer('total').notNull(),
  amount: integer('amount').notNull(),
  digest: text('digest').notNull(),
  payload: jsonb('payload').notNull(),
  result: jsonb('result').notNull().default({}),
  leaseId: uuid('lease_id'),
  leaseUntil: moment('lease_until'),
  expiresOn: moment('expires_on').notNull().default(sql`now()+interval '24 hours'`),
  ...stampColumns,
  sourceOrgId: uuid('source_org_id'),
  sourceId: uuid('source_id'),
  sourceVersion: integer('source_version'),
  decision: jsonb('decision'),
});

/** Контакты операторов с клиентами (CC1). */
export const contacts = pgTable('hdt_contacts', {
  orgId: uuid('org_id').notNull(),
  contactId: uuid('contact_id').primaryKey().default(sql`uuidv7()`),
  ticketId: uuid('ticket_id'),
  callId: uuid('call_id'),
  ownerId: uuid('owner_id').notNull(),
  channel: text('channel').notNull(),
  goal: text('goal').notNull(),
  status: text('status').notNull(),
  version: integer('version').notNull(),
  script: jsonb('script').notNull(),
  answers: jsonb('answers').notNull(),
  summary: text('summary'),
  outcome: text('outcome'),
  startedOn: moment('started_on').notNull(),
  endedOn: moment('ended_on'),
  ...stampColumns,
});

/** Признак открытого контакта в доступном сотруднику обращении (CC1). */
export const contactGates = pgTable('hdt_contact_gates', {
  orgId: uuid('org_id').notNull(),
  contactId: uuid('contact_id').primaryKey(),
  ticketId: uuid('ticket_id').notNull(),
  ...stampColumns,
});

/** Задания и обещания клиентам (CC1). */
export const contactTasks = pgTable('hdt_contact_tasks', {
  orgId: uuid('org_id').notNull(),
  taskId: uuid('task_id').primaryKey().default(sql`uuidv7()`),
  contactId: uuid('contact_id'),
  ownerId: uuid('owner_id'),
  campaignId: uuid('campaign_id'),
  goal: text('goal').notNull(),
  note: text('note').notNull(),
  status: text('status').notNull(),
  version: integer('version').notNull(),
  initialDueOn: moment('initial_due_on').notNull(),
  dueOn: moment('due_on').notNull(),
  attempts: integer('attempts').notNull(),
  result: text('result'),
  finishedOn: moment('finished_on'),
  ...stampColumns,
  remindedOn: moment('reminded_on'),
  dialId: uuid('dial_id'),
  personId: uuid('person_id'),
  contactLanguage: text('contact_language'),
  warningMinutes: integer('warning_minutes').notNull().default(0),
  warnedOn: moment('warned_on'),
  assignedOn: moment('assigned_on'),
  originId: uuid('origin_id'),
  actionOnly: boolean('action_only').notNull().default(false),
  completion: text('completion'),
});

/** Команды и история контактов (CC1). */
export const contactEvents = pgTable('hdt_contact_events', {
  orgId: uuid('org_id').notNull(),
  eventId: uuid('event_id').primaryKey().default(sql`uuidv7()`),
  actorId: uuid('actor_id').notNull(),
  commandId: uuid('command_id').notNull(),
  objectId: uuid('object_id').notNull(),
  eventKind: text('event_kind').notNull(),
  digest: text('digest').notNull(),
  version: integer('version').notNull(),
  details: jsonb('details').notNull(),
  ...stampColumns,
});

/** Редакции оценок контакта (CC1). */
export const contactReviews = pgTable('hdt_contact_reviews', {
  orgId: uuid('org_id').notNull(),
  reviewId: uuid('review_id').primaryKey().default(sql`uuidv7()`),
  contactId: uuid('contact_id').notNull(),
  agentId: uuid('agent_id').notNull(),
  reviewerId: uuid('reviewer_id').notNull(),
  version: integer('version').notNull(),
  status: text('status').notNull(),
  points: jsonb('points').notNull(),
  score: integer('score'),
  isCritical: boolean('is_critical').notNull(),
  evidence: text('evidence').notNull(),
  advice: text('advice').notNull(),
  ...stampColumns,
});

/** Признак отказа по цели без доступа к чужой беседе (CC1). */
export const contactRefusals = pgTable('hdt_contact_refusals', {
  orgId: uuid('org_id').notNull(),
  refusalId: uuid('refusal_id').primaryKey().default(sql`uuidv7()`),
  goal: text('goal').notNull(),
  ...stampColumns,
  releasedOn: moment('released_on'),
  scope: text('scope').notNull().default('goal'),
  target: uuid('target'),
  numberKey: text('number_key'),
});
export { contactReviewDrafts } from './contact-quality-schema';
