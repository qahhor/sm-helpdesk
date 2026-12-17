import { sql } from 'drizzle-orm';
import { boolean, cidr, customType, date, integer, jsonb, pgTable, text, timestamp, uuid, vector } from 'drizzle-orm/pg-core';
import { stampColumns } from '@/db/columns';
import type {
  AgentCallStatus,
  AgentTool,
  AiCutoffReason,
  AiDecision,
  AiHandoffReason,
  AiOutcome,
  AiPurpose,
  CandidateRejectReason,
  CodeAnalysisSource,
  CodeAnalysisStatus,
  CodeChangeKind,
  CodeEntryStatus,
  CodeKind,
  CodeLocation,
  CodeScanStatus,
  CandidateStatus,
  ReportKind,
  ReportStatus,
  TriageField,
  TriageStatus,
} from './pref';

// Модуль hda: AI. Таблицы, ограничения и политики создают миграции drizzle/0072_hda_runs.sql и
// drizzle/0091_hda_first_line.sql, drizzle/0093_hda_triage.sql, drizzle/0094_hda_review.sql,
// drizzle/0095_hda_message_translations.sql. Журнал вызовов не хранит текста запроса и ответа (поправка 101).

/** Деньги с шестью знаками после запятой; драйвер отдаёт numeric строкой. */
const usd = customType<{ data: string }>({ dataType: () => 'numeric(12,6)' });
/** Сумма за месяц: шире строки вызова (план MR3, задача Д). */
const usdTotal = customType<{ data: string }>({ dataType: () => 'numeric(14,6)' });
/** Уверенность выбранного решения (score ранжирования). */
const score = customType<{ data: string }>({ dataType: () => 'numeric(10,6)' });
const moment = (name: string) => timestamp(name, { withTimezone: true });

/** Вызовы модели (логическое имя ai_runs): цель, модель, токены, стоимость, время, итог. */
export const aiRuns = pgTable('hda_runs', {
  orgId: uuid('org_id'),
  runId: uuid('run_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  refId: uuid('ref_id'),
  purpose: text('purpose').$type<AiPurpose>().notNull(),
  model: text('model'),
  inputTokens: integer('input_tokens').notNull().default(0),
  outputTokens: integer('output_tokens').notNull().default(0),
  costUsd: usd('cost_usd').notNull().default('0'),
  latencyMs: integer('latency_ms').notNull().default(0),
  outcome: text('outcome').$type<AiOutcome>().notNull(),
  errorCode: text('error_code'),
  ...stampColumns,
  // Миграция 0091 (веха M5b): обращение, решение кода, повтор, отметка "неверно" и итог разбора.
  /** Обращение первой линии, разбора, перевода сообщения или благодарности. */
  ticketId: uuid('ticket_id'),
  /** Чей предел расходует вызов (решение 11): автор текста, ушедшего в модель; у перевода сообщения сотрудник, который его запустил (решение 0168). */
  userId: uuid('user_id'),
  decision: text('decision').$type<AiDecision>(),
  handoffReason: text('handoff_reason').$type<AiHandoffReason>(),
  solutionId: uuid('solution_id'),
  confidence: score('confidence'),
  inputHash: text('input_hash'),
  flaggedBy: uuid('flagged_by'),
  flaggedOn: moment('flagged_on'),
  flagReason: text('flag_reason'),
  reviewResult: text('review_result'),
  // Миграция 0093 (веха M5b, задача 7): найденные решения для блока AI сотрудника, без текста.
  found: jsonb('found').$type<FoundRef[]>(),
  // Миграция 0094 (веха M5b, задача 8): комментарий сотрудника к отметке "неверно".
  flagComment: text('flag_comment'),
  // Миграция 0217 (решение 0239): стоимость ответа справки посетителю, у остальных целей ноль. cost_usd у него ноль.
  visitorCostUsd: usd('visitor_cost_usd').notNull().default('0'),
});

/** Найденное решение в строке журнала: идентификатор, номер и оценка ранжирования. */
export type FoundRef = { articleId: string; number: number; score: number };

/** Организации, отключённые от помощника до конца месяца пределом расходов (план M5b, решение 11). */
export const aiOrgCutoffs = pgTable('hda_org_cutoffs', {
  cutoffId: uuid('cutoff_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  /** Пусто: отключение всех (100% месячного предела). */
  orgId: uuid('org_id'),
  /** Первое число месяца по Ташкенту. */
  month: date('month').notNull(),
  reason: text('reason').$type<AiCutoffReason>().notNull(),
  liftedOn: moment('lifted_on'),
  liftedBy: uuid('lifted_by'),
  ...stampColumns,
});

/**
 * Ответы справки посетителям отключены до конца месяца: исчерпан их месячный предел (веха K4, KB-48; миграция 0217,
 * решение 0239). Помощника в обращениях не отключает; отдельно от hda_org_cutoffs, чтобы прежний код её не видел.
 */
export const aiPublicCutoffs = pgTable('hda_public_cutoffs', {
  cutoffId: uuid('cutoff_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  /** Первое число месяца по Ташкенту. */
  month: date('month').notNull(),
  liftedOn: moment('lifted_on'),
  liftedBy: uuid('lifted_by'),
  ...stampColumns,
});

/**
 * Расход на AI за месяц по Ташкенту (план MR3, задача Д; миграция 0341): ведёт триггер на hda_runs. Раздел assistant:
 * строка на организацию и строка итога (orgId пусто); раздел public (ответы посетителям): строка итога. Только система.
 */
export const aiMonthSpend = pgTable('hda_month_spend', {
  spendId: uuid('spend_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  month: date('month').notNull(),
  scope: text('scope').$type<AiSpendScope>().notNull(),
  orgId: uuid('org_id'),
  spentUsd: usdTotal('spent_usd').notNull().default('0'),
  ...stampColumns,
});

/** Резерв оценки вызова модели на время запроса (план MR3, задача Д; миграция 0341). Только система. */
export const aiSpendReservations = pgTable('hda_spend_reservations', {
  reservationId: uuid('reservation_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  month: date('month').notNull(),
  scope: text('scope').$type<AiSpendScope>().notNull(),
  orgId: uuid('org_id'),
  usd: usdTotal('usd').notNull(),
  ...stampColumns,
  // Столбцы добавлены миграцией 0560 и стоят в базе после служебных (порядок сверяет schema-drift).
  /** Цель и пользователь вызова: суточные пределы считают журнал и открытые резервы (HDA2, К1, миграция 0560). */
  purpose: text('purpose').$type<AiPurpose>(),
  userId: uuid('user_id'),
});

/** Раздел расхода: помощник (все цели, кроме ответов справки посетителям) или ответы посетителям. */
export type AiSpendScope = 'assistant' | 'public';

/** Предложения разбора (логическое имя triage_suggestions, FR-TRI-01..06; план M5b, решение 18). Клиент не видит. */
export const aiTriageSuggestions = pgTable('hda_triage_suggestions', {
  suggestionId: uuid('suggestion_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  orgId: uuid('org_id').notNull(),
  ticketId: uuid('ticket_id').notNull(),
  runId: uuid('run_id').notNull(),
  field: text('field').$type<TriageField>().notNull(),
  value: text('value').notNull(),
  status: text('status').$type<TriageStatus>().notNull().default('pending'),
  decidedBy: uuid('decided_by'),
  decidedOn: moment('decided_on'),
  ...stampColumns,
});

/** Поля разбора, отключённые ночной задачей за низкую долю принятых (FR-TRI-04). */
export const aiTriageFieldOffs = pgTable('hda_triage_field_offs', {
  offId: uuid('off_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  field: text('field').$type<TriageField>().notNull(),
  month: date('month').notNull(),
  share: customType<{ data: string }>({ dataType: () => 'numeric(5,4)' })('share').notNull(),
  decisions: integer('decisions').notNull(),
  liftedOn: moment('lifted_on'),
  liftedBy: uuid('lifted_by'),
  ...stampColumns,
});

/** Машинный перевод сообщения клиента для сотрудника (FR-AG-11; план M5b, решение 24). Клиент не видит, живёт 24 часа. */
export const aiMessageTranslations = pgTable('hda_message_translations', {
  translationId: uuid('translation_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  orgId: uuid('org_id').notNull(),
  ticketId: uuid('ticket_id').notNull(),
  messageId: uuid('message_id').notNull(),
  locale: text('locale').$type<'ru' | 'uz' | 'en'>().notNull(),
  status: text('status').$type<'pending' | 'ready' | 'failed'>().notNull().default('pending'),
  text: text('text'),
  requestedBy: uuid('requested_by').notNull(),
  ...stampColumns,
});

/** Сводка переписки для сотрудника (веха CMP1-1, часть Б; решение 0350). Миграция 0330. Клиент не видит. */
export type TicketSummaryValue = { asks: string; done: string; open: string[] };

/** Сводка обращения по кнопке "Сводка" (логическое имя ticket_summaries). Строки живут 24 часа. */
export const aiTicketSummaries = pgTable('hda_ticket_summaries', {
  summaryId: uuid('summary_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  orgId: uuid('org_id').notNull(),
  ticketId: uuid('ticket_id').notNull(),
  messageCount: integer('message_count').notNull(),
  locale: text('locale').$type<'ru' | 'uz' | 'en'>().notNull(),
  status: text('status').$type<'pending' | 'ready' | 'failed'>().notNull().default('pending'),
  summary: jsonb('summary').$type<TicketSummaryValue>(),
  requestedBy: uuid('requested_by').notNull(),
  ...stampColumns,
});

/** Перевод ответа сотрудника фоновым процессом (решение 0361). Миграция 0345. Видит только тот, кто попросил. */
export const aiReplyTranslations = pgTable('hda_reply_translations', {
  translationId: uuid('translation_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  orgId: uuid('org_id').notNull(),
  ticketId: uuid('ticket_id').notNull(),
  requestedBy: uuid('requested_by').notNull(),
  fromLocale: text('from_locale').$type<'ru' | 'uz' | 'en'>().notNull(),
  toLocale: text('to_locale').$type<'ru' | 'uz' | 'en'>().notNull(),
  sourceText: text('source_text').notNull(),
  status: text('status').$type<'pending' | 'ready' | 'limited' | 'failed'>().notNull().default('pending'),
  resultText: text('result_text'),
  ...stampColumns,
});

/** Находка проверки текста кандидата для подсветки (FR-CAND-09): вид и найденный кусок. */
export type CandidateFinding = { kind: string; text: string };

/** Кандидаты в решения (логическое имя solution_candidates, веха M5c, задача 9). Миграция 0106. Клиент не видит. */
export const solutionCandidates = pgTable('hda_solution_candidates', {
  candidateId: uuid('candidate_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  moduleId: uuid('module_id'),
  articleId: uuid('article_id'),
  decidedBy: uuid('decided_by'),
  locale: text('locale').notNull(),
  title: text('title').notNull(),
  problem: text('problem').notNull().default(''),
  steps: jsonb('steps').$type<string[]>().notNull().default([]),
  findings: jsonb('findings').$type<CandidateFinding[]>().notNull().default([]),
  embedding: vector('embedding', { dimensions: 1024 }),
  status: text('status').$type<CandidateStatus>().notNull().default('new'),
  sourceCount: integer('source_count').notNull().default(0),
  orgCount: integer('org_count').notNull().default(0),
  rejectedAtSourceCount: integer('rejected_at_source_count'),
  rejectReason: text('reject_reason').$type<CandidateRejectReason>(),
  rejectComment: text('reject_comment'),
  decidedOn: moment('decided_on'),
  ...stampColumns,
});

/** Обращения-источники кандидата (логическое имя solution_candidate_sources). Одно обращение, один кандидат. */
export const candidateSources = pgTable('hda_candidate_sources', {
  orgId: uuid('org_id').notNull(),
  sourceId: uuid('source_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  candidateId: uuid('candidate_id').notNull(),
  ticketId: uuid('ticket_id').notNull(),
  ...stampColumns,
});

// --- AI-сотрудник (веха M8b, задача 1). Миграция 0109. Клиент не видит ни одной строки ---

/** Токены AI-сотрудников (логическое имя agent_tokens). Значение токена не хранится: только хеш и последние 4 знака. */
export const agentTokens = pgTable('hda_agent_tokens', {
  tokenId: uuid('token_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  name: text('name').notNull(),
  staffUserId: uuid('staff_user_id').notNull(),
  tokenHash: text('token_hash').notNull(),
  tokenLast4: text('token_last4').notNull(),
  tools: text('tools').array().$type<AgentTool[]>().notNull(),
  allowedIps: cidr('allowed_ips').array().notNull(),
  expiresAt: moment('expires_at').notNull(),
  revokedAt: moment('revoked_at'),
  lastUsedAt: moment('last_used_at'),
  dailyLimit: integer('daily_limit').notNull().default(2000),
  parentTokenId: uuid('parent_token_id'),
  ticketId: uuid('ticket_id'),
  noteLimit: integer('note_limit'),
  notesWritten: integer('notes_written').notNull().default(0),
  isEventParent: boolean('is_event_parent').notNull().default(false),
  ...stampColumns,
  /** Назначение токена запуска: ticket или code_analysis (миграция 0123, решение 0134). */
  purpose: text('purpose').$type<'ticket' | 'code_analysis'>().notNull().default('ticket'),
});

/** Журнал вызовов инструментов (логическое имя agent_tool_calls). Аргументов и текста ответов нет. */
export const agentToolCalls = pgTable('hda_agent_tool_calls', {
  callId: uuid('call_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  tokenId: uuid('token_id').notNull(),
  tool: text('tool').notNull(),
  argsDigest: text('args_digest'),
  objectRefs: jsonb('object_refs').$type<AgentObjectRef[]>().notNull().default([]),
  status: text('status').$type<AgentCallStatus>().notNull(),
  durationMs: integer('duration_ms').notNull().default(0),
  ...stampColumns,
});

/** Объект вызова в журнале: вид и номер (обращение, решение, проблема, идея) или идентификатор (кандидат, пробел в знаниях). */
export type AgentObjectRef = { kind: 'ticket' | 'solution' | 'problem' | 'idea' | 'candidate' | 'report' | 'code_scan' | 'code_entry' | 'gap'; ref: string | number };

/** Сводки AI-сотрудника (логическое имя agent_reports). */
export const agentReports = pgTable('hda_agent_reports', {
  reportId: uuid('report_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  kind: text('kind').$type<ReportKind>().notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  periodFrom: moment('period_from'),
  periodTo: moment('period_to'),
  chatFields: jsonb('chat_fields').$type<Record<string, unknown>>(),
  tokenId: uuid('token_id').notNull(),
  status: text('status').$type<ReportStatus>().notNull().default('unverified'),
  reviewedBy: uuid('reviewed_by'),
  reviewedOn: moment('reviewed_on'),
  ...stampColumns,
  /** Когда портал отправил сообщение по сводке в чат команды (веха M8b, задача 10; миграция 0116). */
  chatSentOn: moment('chat_sent_on'),
});

/** Всплески сигнатур (веха M8b, задача 8; миграция 0114). Пишет система, проблему по всплеску ставит сотрудник. */
export const signatureSpikes = pgTable('hda_signature_spikes', {
  spikeId: uuid('spike_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  problemId: uuid('problem_id'),
  signature: text('signature').notNull(),
  orgCount: integer('org_count').notNull(),
  ticketCount: integer('ticket_count').notNull(),
  windowMinutes: integer('window_minutes').notNull(),
  detectedOn: moment('detected_on').notNull().defaultNow(),
  ...stampColumns,
});

/** Исходящая очередь событий для AI-сотрудника (веха M8b, задача 9; миграция 0115). Только система. */
export const agentEvents = pgTable('hda_agent_events', {
  eventId: uuid('event_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  ticketId: uuid('ticket_id'),
  spikeId: uuid('spike_id'),
  runTokenId: uuid('run_token_id'),
  kind: text('kind').notNull(),
  body: jsonb('body').$type<Record<string, unknown>>().notNull(),
  status: text('status').$type<'queued' | 'sent' | 'failed'>().notNull().default('queued'),
  attempts: integer('attempts').notNull().default(0),
  nextAttemptOn: moment('next_attempt_on').notNull().defaultNow(),
  lastStatus: integer('last_status'),
  sentOn: moment('sent_on'),
  ...stampColumns,
});

/** Причина отклонения отчёта о сканировании: код правила и путь поля, без значений (план M8c, решение 5). */
export type CodeRejectReason = { rule: string; path: string };
/** Экран модуля из карты модулей: код и название по языкам. */
export type CodeScreen = { code: string; name: Record<string, string> };
const confidence = customType<{ data: string }>({ dataType: () => 'numeric(3,2)' });

/** История сканирований кода (логическое имя code_scans, веха M8c, задача 1; миграция 0118). Кода нет. */
export const codeScans = pgTable('hda_code_scans', {
  scanId: uuid('scan_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  tokenId: uuid('token_id').notNull(),
  scanKey: text('scan_key').notNull(),
  repository: text('repository').notNull(),
  commitRef: text('commit_ref').notNull(),
  status: text('status').$type<CodeScanStatus>().notNull().default('accepted'),
  addedCount: integer('added_count').notNull().default(0),
  changedCount: integer('changed_count').notNull().default(0),
  removedCount: integer('removed_count').notNull().default(0),
  errorCount: integer('error_count').notNull().default(0),
  moduleCount: integer('module_count').notNull().default(0),
  rejectReasons: jsonb('reject_reasons').$type<CodeRejectReason[]>().notNull().default([]),
  receivedOn: moment('received_on').notNull().defaultNow(),
  chatSentOn: moment('chat_sent_on'),
  ...stampColumns,
});

/** Каталог ошибок из сканирования (логическое имя code_error_entries). Сигнатура генерируется базой из ключа. */
export const codeErrorEntries = pgTable('hda_code_error_entries', {
  entryId: uuid('entry_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  scanId: uuid('scan_id').notNull(),
  moduleId: uuid('module_id'),
  approvedBy: uuid('approved_by'),
  key: text('key').notNull(),
  signature: text('signature')
    .notNull()
    .generatedAlwaysAs(sql`app.hda_code_key_signature(key)`),
  code: text('code'),
  repository: text('repository').notNull(),
  moduleCode: text('module_code'),
  raisedIn: jsonb('raised_in').$type<CodeLocation[]>().notNull().default([]),
  conditions: text('conditions').notNull(),
  userCause: text('user_cause').notNull(),
  whatToCheck: jsonb('what_to_check').$type<string[]>().notNull().default([]),
  kind: text('kind').$type<CodeKind>().notNull(),
  confidence: confidence('confidence').notNull(),
  status: text('status').$type<CodeEntryStatus>().notNull().default('draft'),
  changeKind: text('change_kind').$type<CodeChangeKind>().notNull().default('new'),
  scanDigest: text('scan_digest').notNull(),
  approvedOn: moment('approved_on'),
  rejectReason: text('reject_reason'),
  ...stampColumns,
});

/** Шаблоны сообщения записи по языкам (логическое имя code_error_templates). Выражение генерирует база. */
export const codeErrorTemplates = pgTable('hda_code_error_templates', {
  templateId: uuid('template_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  entryId: uuid('entry_id').notNull(),
  locale: text('locale').notNull(),
  template: text('template').notNull(),
  pattern: text('pattern')
    .notNull()
    .generatedAlwaysAs(sql`app.hda_code_pattern(template)`),
  ...stampColumns,
  /** Слова шаблона вне подстановок строчными (миграция 0122, решение 0134): генерирует база. */
  literals: text('literals')
    .array()
    .notNull()
    .generatedAlwaysAs(sql`app.hda_code_literals(template)`),
});

/** Карта модулей и экранов из сканирования (логическое имя code_module_notes). Утверждает администратор. */
export const codeModuleNotes = pgTable('hda_code_module_notes', {
  noteId: uuid('note_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  scanId: uuid('scan_id').notNull(),
  decidedBy: uuid('decided_by'),
  moduleCode: text('module_code').notNull(),
  repository: text('repository').notNull(),
  name: jsonb('name').$type<Record<string, string>>().notNull(),
  summary: text('summary').notNull().default(''),
  dependsOn: text('depends_on').array().notNull().default([]),
  screens: jsonb('screens').$type<CodeScreen[]>().notNull().default([]),
  status: text('status').$type<CodeEntryStatus>().notNull().default('draft'),
  changeKind: text('change_kind').$type<CodeChangeKind>().notNull().default('new'),
  scanDigest: text('scan_digest').notNull(),
  decidedOn: moment('decided_on'),
  ...stampColumns,
});

/** Запросы анализа обращения по коду (логическое имя code_analysis_requests). Клиент не видит. */
export const codeAnalysisRequests = pgTable('hda_code_analysis_requests', {
  orgId: uuid('org_id').notNull(),
  requestId: uuid('request_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  ticketId: uuid('ticket_id').notNull(),
  requestedBy: uuid('requested_by'),
  noteMessageId: uuid('note_message_id'),
  source: text('source').$type<CodeAnalysisSource>().notNull(),
  status: text('status').$type<CodeAnalysisStatus>().notNull().default('pending'),
  dueOn: moment('due_on').notNull(),
  finishedOn: moment('finished_on'),
  ...stampColumns,
});

export type CodeScanRow = typeof codeScans.$inferSelect;
export type CodeEntryRow = typeof codeErrorEntries.$inferSelect;
export type CodeTemplateRow = typeof codeErrorTemplates.$inferSelect;
export type CodeModuleNoteRow = typeof codeModuleNotes.$inferSelect;
export type CodeAnalysisRequestRow = typeof codeAnalysisRequests.$inferSelect;

export type AgentTokenRow = typeof agentTokens.$inferSelect;
export type AgentToolCallRow = typeof agentToolCalls.$inferSelect;
export type AgentReportRow = typeof agentReports.$inferSelect;

/** Источник свободного ответа в строке: номер во входе модели, вид, идентификатор, номер статьи, заголовок. */
export type FreeAnswerSourceRef = { ref: number; kind: string; id: string; number: number | null; title: string };
/** Нарушение проверки свободного ответа кодом (checkFreeAnswer): вид и короткий образец. */
export type FreeAnswerIssueRow = { kind: string; sample: string };

/** Свободные ответы помощника в режиме "тень" (решение 0450, HG1-3). Миграция 0400. Клиент не видит. */
export const aiFreeAnswers = pgTable('hda_free_answers', {
  freeAnswerId: uuid('free_answer_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  orgId: uuid('org_id').notNull(),
  ticketId: uuid('ticket_id').notNull(),
  runId: uuid('run_id'),
  mode: text('mode').$type<'shadow'>().notNull(),
  locale: text('locale').$type<'ru' | 'uz' | 'en'>().notNull(),
  status: text('status').$type<'passed' | 'rejected' | 'declined' | 'failed'>().notNull(),
  answerText: text('answer_text'),
  sources: jsonb('sources').$type<FreeAnswerSourceRef[]>().notNull().default([]),
  issues: jsonb('issues').$type<FreeAnswerIssueRow[]>().notNull().default([]),
  verdict: text('verdict').$type<'correct' | 'wrong'>(),
  verdictBy: uuid('verdict_by'),
  verdictOn: moment('verdict_on'),
  ...stampColumns,
  /** Причина "неверно" из AI_FLAG_REASONS (HDA2, У11, миграция 0564; в базе после служебных столбцов). */
  verdictReason: text('verdict_reason'),
});

/** Действия помощника из белого списка (решение 0450, HG1-6, решение 0451). Миграция 0402. Клиент не видит. */
export const aiActions = pgTable('hda_ai_actions', {
  actionId: uuid('action_id')
    .primaryKey()
    .default(sql`uuidv7()`),
  orgId: uuid('org_id').notNull(),
  ticketId: uuid('ticket_id').notNull(),
  freeAnswerId: uuid('free_answer_id'),
  mode: text('mode').$type<'shadow'>().notNull(),
  name: text('name').$type<'ticket_status' | 'open_tickets' | 'known_problems' | 'support_hours'>().notNull(),
  params: jsonb('params').$type<{ ticketNumber?: number }>().notNull().default({}),
  outcome: text('outcome').$type<'ok' | 'empty' | 'not_found' | 'failed'>().notNull(),
  itemCount: integer('item_count').notNull().default(0),
  ...stampColumns,
});
