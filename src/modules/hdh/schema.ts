import { sql } from 'drizzle-orm';
import { boolean, customType, date, integer, jsonb, pgTable, primaryKey, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { stampColumns } from '@/db/columns';
import type { Queue } from '@/modules/hdt/pref';
import type { AccountKind, AccountPurpose, AccountSecretName, AccountStatus, CallDirection, CallOutcome, CallStatus, InboundResult, ThreadKind, ThreadStatus, TranscriptFailure, TranscriptQuality, TranscriptState, VisitorTurn } from './pref';

// Модуль hdh: каналы связи. Таблицы и политики RLS создают миграции drizzle/0258_hdh_channels.sql и
// drizzle/0259_hdh_inbound.sql, сессии посетителей сайта drizzle/0274_hdh_visitor_sessions.sql, шаблоны WhatsApp
// drizzle/0276_hdh_whatsapp.sql, звонки АТС drizzle/0280_hdh_calls.sql. Здесь только описание
// колонок для запросов.

const moment = (name: string) => timestamp(name, { withTimezone: true });
/** Доллары с четырьмя знаками (учёт WhatsApp, C5): тип записан так же, как в миграции. */
const usd4 = customType<{ data: string }>({ dataType: () => 'numeric(12,4)' });

/** Аккаунты каналов (ТЗ 19.13). Секретов нет: secret_ref называет переменную окружения. */
export const channelAccounts = pgTable('hdh_accounts', {
  accountId: uuid('account_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  kind: text('kind').$type<AccountKind>().notNull(),
  name: text('name').notNull(),
  config: jsonb('config').$type<Record<string, unknown>>().notNull().default({}),
  secretRef: text('secret_ref'),
  webhookKeyHash: text('webhook_key_hash').notNull(),
  status: text('status').$type<AccountStatus>().notNull().default('active'),
  lastInboundOn: moment('last_inbound_on'),
  ...stampColumns,
  /** Миграция 0320 (решение 0331): основной аккаунт своего вида, не больше одного на вид. */
  isPrimary: boolean('is_primary').notNull().default(false),
  /** Миграция 0321 (план EXT1-3): открытый ключ встраивания чата сайта. */
  embedKey: text('embed_key'),
});

/** Профиль аккаунта канала (миграция 0321, план EXT1-3): назначение, очередь, ответ AI. Нет строки: значения по умолчанию. */
export const accountProfiles = pgTable('hdh_account_profiles', {
  accountId: uuid('account_id').primaryKey(),
  purpose: text('purpose').$type<AccountPurpose>().notNull().default('support'),
  queue: text('queue').$type<Queue>().notNull().default('l1'),
  aiEnabled: boolean('ai_enabled').notNull().default(true),
  ...stampColumns,
  /** Справка чата сайта (EXT1-4d, миграция 0327): поиск и ответ справки только по её пространству; пусто: общая. */
  helpSiteId: uuid('help_site_id'),
});

/** Адреса сайтов чата сайта (миграция 0321, план EXT1-3): один сайт у одного виджета. */
export const accountOrigins = pgTable('hdh_account_origins', {
  accountId: uuid('account_id').notNull(),
  origin: text('origin').notNull(),
  ...stampColumns,
});

/** Секреты аккаунтов каналов (миграция 0320, план EXT1-2, решение 2): только зашифрованными, читает и пишет система. */
export const accountSecrets = pgTable('hdh_account_secrets', {
  accountId: uuid('account_id').notNull(),
  name: text('name').$type<AccountSecretName>().notNull(),
  sealed: text('sealed').notNull(),
  ...stampColumns,
});

/** Диалоги каналов: личный чат, группа, номер. */
export const channelThreads = pgTable('hdh_threads', {
  threadId: uuid('thread_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  accountId: uuid('account_id').notNull(),
  kind: text('kind').$type<ThreadKind>().notNull(),
  externalId: text('external_id').notNull(),
  userId: uuid('user_id'),
  orgId: uuid('org_id'),
  linkedBy: uuid('linked_by'),
  settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
  lastInboundOn: moment('last_inbound_on'),
  status: text('status').$type<ThreadStatus>().notNull().default('active'),
  statusReason: text('status_reason'),
  ...stampColumns,
});

/** Обращение и диалог, в котором оно ведётся. */
export const ticketChannelLinks = pgTable('hdh_ticket_links', {
  linkId: uuid('link_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  ticketId: uuid('ticket_id').notNull(),
  threadId: uuid('thread_id').notNull(),
  rootExternalMessageId: text('root_external_message_id'),
  isActive: boolean('is_active').notNull().default(true),
  ...stampColumns,
  /** Миграция 0267 (веха C2): ответ AI-помощника ушёл в эту группу, второй не уходит. */
  aiPostedOn: moment('ai_posted_on'),
});

/** Сообщение обращения и его идентификатор в канале. */
export const channelMessageRefs = pgTable('hdh_message_refs', {
  refId: uuid('ref_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  threadId: uuid('thread_id').notNull(),
  ticketId: uuid('ticket_id').notNull(),
  messageId: uuid('message_id'),
  outboxId: uuid('outbox_id'),
  externalMessageId: text('external_message_id').notNull(),
  direction: text('direction').$type<'in' | 'out'>().notNull(),
  ...stampColumns,
});

/** Сырые события каналов: запись один раз, разбор один раз (CH-13). */
export const channelInbound = pgTable('hdh_inbound', {
  inboundId: uuid('inbound_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  accountId: uuid('account_id').notNull(),
  externalEventId: text('external_event_id').notNull(),
  raw: jsonb('raw').$type<unknown>().notNull(),
  receivedOn: moment('received_on').notNull().defaultNow(),
  occurredOn: moment('occurred_on'),
  processedOn: moment('processed_on'),
  result: text('result').$type<InboundResult>(),
  attempts: integer('attempts').notNull().default(0),
  threadId: uuid('thread_id'),
  ticketId: uuid('ticket_id'),
  ...stampColumns,
});

/** Сессии посетителя сайта в чате без входа (C4, ТЗ 19.13 "visitor_sessions"). Только система. */
export const visitorSessions = pgTable('hdh_visitor_sessions', {
  sessionId: uuid('session_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  tokenHash: text('token_hash').notNull(),
  name: text('name').notNull(),
  phone: text('phone').notNull(),
  locale: text('locale').$type<'ru' | 'uz' | 'en'>().notNull(),
  ipHash: text('ip_hash'),
  page: text('page'),
  turns: jsonb('turns').$type<VisitorTurn[]>().notNull().default([]),
  guestUserId: uuid('guest_user_id'),
  ticketId: uuid('ticket_id'),
  handedOffOn: moment('handed_off_on'),
  spamOn: moment('spam_on'),
  lastActiveOn: moment('last_active_on').notNull().defaultNow(),
  expiresOn: moment('expires_on').notNull(),
  ...stampColumns,
  /** Миграция 0321 (план EXT1-3): виджет, через который открыта сессия; пусто: основной чат сайта. */
  accountId: uuid('account_id'),
});

/** Шаблоны WhatsApp из кабинета Meta (C5, ТЗ 19.13 "wa_templates", CH-33). Читают сотрудники, пишет система. */
export const waTemplates = pgTable('hdh_wa_templates', {
  templateId: uuid('template_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  accountId: uuid('account_id').notNull(),
  name: text('name').notNull(),
  locale: text('locale').notNull(),
  category: text('category').notNull(),
  status: text('status').notNull(),
  body: text('body').notNull().default(''),
  variables: smallint('variables').notNull().default(0),
  syncedOn: moment('synced_on').notNull().defaultNow(),
  ...stampColumns,
});

/** Платные сообщения WhatsApp по месяцам и категориям (C5, ТЗ 19.13 "channel_usage", CH-34). Читает admin. */
export const channelUsage = pgTable('hdh_channel_usage', {
  usageId: uuid('usage_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  accountId: uuid('account_id').notNull(),
  month: date('month').notNull(),
  category: text('category').notNull(),
  count: integer('count').notNull().default(0),
  estCost: usd4('est_cost').notNull().default('0'),
  ...stampColumns,
});

/** Звонки АТС (C6, ТЗ 19.13 "calls"): читают сотрудники и система, разбор пишет сотрудник, остальное система. */
export const calls = pgTable('hdh_calls', {
  callId: uuid('call_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  accountId: uuid('account_id').notNull(),
  externalCallId: text('external_call_id').notNull(),
  direction: text('direction').$type<CallDirection>().notNull(),
  clientNumber: text('client_number'),
  extension: text('extension'),
  staffUserId: uuid('staff_user_id'),
  userId: uuid('user_id'),
  orgId: uuid('org_id'),
  ticketId: uuid('ticket_id'),
  status: text('status').$type<CallStatus>().notNull().default('ringing'),
  outcome: text('outcome').$type<CallOutcome>(),
  startedOn: moment('started_on').notNull(),
  answeredOn: moment('answered_on'),
  endedOn: moment('ended_on'),
  durationS: integer('duration_s'),
  summary: text('summary'),
  boundBy: uuid('bound_by'),
  boundOn: moment('bound_on'),
  ...stampColumns,
  identityCheckedOn: moment('identity_checked_on'),
  cc1MediaBlocked: boolean('cc1_media_blocked').notNull().default(false),
});

/** Внутренние номера сотрудников на АТС (C6, ТЗ 19.13 "staff_extensions"): читают сотрудники, пишет admin. */
export const staffExtensions = pgTable(
  'hdh_staff_extensions',
  {
    userId: uuid('user_id').notNull(),
    extension: text('extension').notNull(),
    ...stampColumns,
    /** Миграция 0320 (решение 0331): АТС, на которой у сотрудника этот номер. */
    accountId: uuid('account_id').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.accountId] })],
);

/**
 * Ссылки АТС на записи разговоров (C7, миграция 0283; CH-45, CH-49): зашифрованы secret-box, один звонок - одна
 * ссылка. Читают сотрудники и система, пишет система. Звука в портале нет.
 */
export const callRecordings = pgTable('hdh_call_recordings', {
  recordingId: uuid('recording_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  callId: uuid('call_id').notNull(),
  sealedUrl: text('sealed_url').notNull(),
  receivedOn: moment('received_on').notNull().defaultNow(),
  deleteAfter: moment('delete_after').notNull(),
  ...stampColumns,
});

/**
 * Машинные расшифровки звонков и голосовых вложений (C7, миграция 0284; CH-50, CH-30). Источник ровно один. Читают
 * сотрудники и система; сотрудник ставит запрос и повторяет неудачный, текст пишет система.
 */
export const callTranscripts = pgTable('hdh_call_transcripts', {
  transcriptId: uuid('transcript_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  callId: uuid('call_id'),
  attachmentId: uuid('attachment_id'),
  provider: text('provider').notNull(),
  language: text('language'),
  state: text('state').$type<TranscriptState>().notNull().default('pending'),
  body: text('body'),
  summary: text('summary'),
  isMachine: boolean('is_machine').notNull().default(true),
  durationS: integer('duration_s'),
  failure: text('failure').$type<TranscriptFailure>(),
  requestedBy: uuid('requested_by'),
  deleteAfter: moment('delete_after').notNull(),
  ...stampColumns,
  /** Отметка качества сотрудником (VC1-2, миграция 0390): good - верно, poor - есть ошибки. */
  quality: text('quality').$type<TranscriptQuality>(),
  qualityBy: uuid('quality_by'),
  qualityOn: moment('quality_on'),
});
