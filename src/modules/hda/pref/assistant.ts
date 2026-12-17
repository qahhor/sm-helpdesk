// Модуль hda, слой pref: помощник первой линии, пределы, разбор, тексты помощника и разбор ответов AI.

import { AI_NEW_ORG_DEFAULT_SETTING } from '@/modules/hdu/pref';
import type { AiPurpose } from './calls';

// --- Помощник первой линии и пределы (план M5b, решения 1, 8, 11, 18) ---

/**
 * Режимы свободных ответов помощника (решение 0450, план HG1). off: только ответ решением (FR-AI-03, вид 1). shadow:
 * свободный ответ пишется и проверяется, но его видит только сотрудник. pilot и on появятся в HG1-5.
 */
export const AI_FREE_MODES = ['off', 'shadow'] as const;
export type AiFreeMode = (typeof AI_FREE_MODES)[number];
/**
 * Действия чтения помощника из белого списка (решение 0450, FR-AI-20 в новой редакции; HG1-6, решение 0451). Модель
 * только просит действие, выполняет код от имени автора обращения под его правами (RLS). Изменений среди них нет.
 */
export const AI_READ_ACTIONS = ['ticket_status', 'open_tickets', 'known_problems', 'support_hours'] as const;
export type AiReadAction = (typeof AI_READ_ACTIONS)[number];
/** Исход действия чтения в журнале hda_ai_actions. */
export const AI_ACTION_OUTCOMES = ['ok', 'empty', 'not_found', 'failed'] as const;
export type AiActionOutcome = (typeof AI_ACTION_OUTCOMES)[number];
/** Не больше строк в результате действия: открытых обращений и известных проблем. */
export const AI_ACTION_MAX_ITEMS = 5;
/** Сколько дней хранится свободный ответ режима "тень" (решение 0450). */
export const AI_FREE_ANSWER_TTL_DAYS = 90;

/** Коды настроек AI в hdc_settings. Меняет admin со свежим входом, запись в журнал аудита. */
export const AI_SETTINGS = {
  enabled: 'ai.enabled',
  triageEnabled: 'ai.triage_enabled',
  minScore: 'ai.min_score',
  restrictedTopics: 'ai.restricted_topics',
  monthlyBudgetUsd: 'ai.monthly_budget_usd',
  userDailyLimit: 'ai.user_daily_limit',
  orgDailyLimit: 'ai.org_daily_limit',
  cutoffShare: 'ai.cutoff_share',
  models: 'ai.models',
  triageFieldsOff: 'ai.triage_fields_off',
  // AI-обработка новых организаций (план M9, решение 10): код общий с модулем hdu, который его читает при входе.
  newOrgDefault: AI_NEW_ORG_DEFAULT_SETTING,
  // Режим свободных ответов помощника (решение 0450, план HG1): off, shadow, дальше pilot и on.
  freeMode: 'ai.free.mode',
  // Действия чтения в свободных ответах (HG1-6, решение 0451): по умолчанию выключены.
  readActions: 'ai.actions.enabled',
  // Тень свободных ответов (HDA2, М2, решение 0568): доля обращений и общий суточный предел вызовов.
  freeShare: 'ai.free.share',
  freeDailyLimit: 'ai.free.daily_limit',
} as const;

/** Поля предложений разбора (10.5 triage_suggestions, FR-TRI-01, 03). */
export const TRIAGE_FIELDS = ['module', 'type', 'title', 'summary', 'priority_hint'] as const;
export type TriageField = (typeof TRIAGE_FIELDS)[number];
/** Поля, которые принятие меняет в обращении. Резюме и пометка приоритета только показываются сотруднику. */
export const TRIAGE_APPLIED_FIELDS = ['module', 'type', 'title'] as const satisfies readonly TriageField[];
export type TriageAppliedField = (typeof TRIAGE_APPLIED_FIELDS)[number];
export const TRIAGE_STATUSES = ['pending', 'accepted', 'rejected'] as const;
export type TriageStatus = (typeof TRIAGE_STATUSES)[number];
/** Ночная проверка (FR-TRI-04): доля принятых за месяц ниже этой при не менее чем TRIAGE_REVIEW_MIN решениях. */
export const TRIAGE_REVIEW_SHARE = 0.7;
export const TRIAGE_REVIEW_MIN = 30;

/**
 * Значения по умолчанию (решения 8 и 11). Помощник выключен, пока администратор его не включит (решение 4: "помощник
 * включён администратором"). Порог min_score: наименьший score, при котором на синтетическом наборе задачи 11
 * (pnpm eval:ai, tests/eval/ai) нет ложных ответов. На наборе это 0: уверенность подсказки (isConfident) уже отсекает
 * ложные решения. Подстройка на настоящем наборе 15.6 с векторами BGE-M3 заблокирована (нет набора и ключа).
 */
export const AI_DEFAULTS = {
  enabled: false,
  triageEnabled: true,
  minScore: 0,
  monthlyBudgetUsd: 100,
  // Суточный предел дополнительный (его нет в ТЗ 14.5, решение 11 плана M5b): по умолчанию выше часового предела
  // ТЗ, чтобы действовал он (волна 7, T6, решение 0159). Администратор может его снизить.
  userDailyLimit: 100,
  orgDailyLimit: 150,
  cutoffShare: 0.25,
  newOrgDefault: false,
  freeMode: 'off',
  readActions: false,
  // Тень на четверти обращений и не больше 600 вызовов в сутки на всех (HDA2, М2, ответ владельца на вопрос 7).
  freeShare: 0.25,
  freeDailyLimit: 600,
} as const;
/** Ответы AI-помощника: 20 вызовов первой линии в час на пользователя (ТЗ 14.5). В коде: предел ТЗ не настройка. */
export const AI_USER_HOURLY_LIMIT = 20;
/** Доля месячного предела, после которой отключаются организации, которые его расходуют (решение 11). */
export const AI_BUDGET_WARN_SHARE = 0.8;
/**
 * Цели с пределами на пользователя и организацию и отключением организации (решение 11). Уточнение благодарности и
 * перевод сообщения тоже здесь: их вызывает текст одного клиента, и он не должен расходовать общий суточный предел
 * (независимая проверка M5b, I5). Остальные цели (черновики, переводы решений и идей) считает суточный предел 300 (M5).
 * Сводку и перевод ответа агента (CMP1-1, решение 0350) запускает сотрудник кнопкой, как перевод сообщения: предел на
 * сотрудника и отключение организации, без часового предела ответов клиенту. Суточный предел организации считает только
 * цели клиента (AI_CLIENT_PURPOSES, HDA1, решение 0564): переводы сотрудников не выключают помощника её клиентам.
 */
export const AI_USER_LIMIT_PURPOSES: readonly AiPurpose[] = ['first_line', 'triage', 'thanks', 'message_translation', 'ticket_summary', 'reply_translation'];
/**
 * Цели часового предела ТЗ 14.5 ("Ответы AI-помощника: 20 в час на пользователя"): вызовы, которые запускает текст
 * клиента. Перевод сообщения запускает сотрудник кнопкой: он считается на сотрудника и только в суточных пределах
 * (независимая проверка волны 7, R6, решение 0168).
 */
export const AI_USER_HOURLY_PURPOSES: readonly AiPurpose[] = ['first_line', 'triage', 'thanks'];
/** Цели, которые запускает текст клиента: только они считаются в суточном пределе организации (HDA1, решение 0564). */
export const AI_CLIENT_PURPOSES: readonly AiPurpose[] = ['first_line', 'triage', 'thanks'];
/**
 * Теневой свободный ответ (решение 0450): свой суточный предел вызовов на организацию, вне общего предела 300 и вне
 * пределов клиента; отключение организации его останавливает (HDA1, решение 0564).
 */
export const AI_FREE_ANSWER_ORG_DAILY_LIMIT = 150;
/**
 * Сколько заданий первой линии фоновый процесс выполняет разом (HDA1, часть А, решение 0564). Было 2: утренний наплыв
 * 40 обращений в минуту при вызове 8-15 с держал половину дольше 60 с, и сторож передавал их людям при здоровом API.
 */
export const AI_FIRST_LINE_CONCURRENCY = 6;
/** Задания тени свободных ответов разом (было 1): до двух вызовов по 25 с на задание (HDA1, часть А). */
export const AI_FREE_ANSWER_CONCURRENCY = 2;
/**
 * Задания сотрудника разом: сводка, перевод сообщения, разбор (HDA2, М7, решение 0568). Было по одному: сводка до
 * 25 с, и десятая за минуту ждала дольше окна опроса страницы.
 */
export const AI_STAFF_JOB_CONCURRENCY = 3;
/** Разбор обращения старше этого не делается: сотрудник уже разобрал его сам (HDA2, М7). */
export const AI_TRIAGE_STALE_MS = 10 * 60_000;
/** Перевод ответа сотрудника старше этого не выполняется: поле ждёт его 40 секунд (HDA2, М13, решение 0568). */
export const AI_REPLY_TRANSLATION_STALE_MS = 45_000;
/** Сколько раз в сутки модель уточняет благодарность в одном обращении (I5): дальше остаётся решение кода. */
export const AI_THANKS_PER_TICKET_DAY = 1;
/** Повтор того же текста в организации ищется за столько часов (решение 12). */
export const AI_REPEAT_HOURS = 24;
/**
 * Причины отключения: budget_share у организации, budget_total у всех (hda_org_cutoffs.reason); kb_public: исчерпан
 * месячный предел ответов справки посетителям, отключены только они (веха K4; с миграции 0217 строка hda_public_cutoffs,
 * решение 0239).
 */
export const AI_CUTOFF_REASONS = ['budget_share', 'budget_total', 'kb_public'] as const;
export type AiCutoffReason = (typeof AI_CUTOFF_REASONS)[number];

// --- Тексты помощника по идентификаторам (план M5b, решение 10) ---

/** Вступления к ответу решением: тексты в messages/*.json (client.tez.intro.*). Модель выбирает только идентификатор. */
export const INTRO_TEMPLATE_IDS = ['likely_solution', 'exact_error', 'similar_case', 'known_steps'] as const;
export type IntroTemplateId = (typeof INTRO_TEMPLATE_IDS)[number];

/** Вопросы перед передачей (FR-AI-05): тексты в messages/*.json (client.tez.questions.*). */
export const HANDOFF_QUESTION_IDS = ['version', 'steps', 'since_when', 'screenshot', 'period_filters', 'other_user'] as const;
export type HandoffQuestionId = (typeof HANDOFF_QUESTION_IDS)[number];

/** Какие вопросы допустимы для типа обращения: лишние код отбрасывает, что бы ни выбрала модель. */
export const QUESTIONS_BY_TYPE: Readonly<Record<'bug' | 'question' | 'service_request', readonly HandoffQuestionId[]>> = {
  bug: ['version', 'steps', 'since_when', 'screenshot', 'other_user'],
  question: ['period_filters', 'screenshot', 'steps'],
  service_request: ['version', 'other_user'],
};
/** Не больше трёх вопросов перед передачей (FR-AI-05). */
export const HANDOFF_QUESTIONS_MAX = 3;

// --- Разбор ответов помощника (план M5b, задача 8; FR-AI-16, экран "Разбор ответов AI") ---

/** Причины отметки ответа неверным: код в hda_runs.flag_reason, подпись в messages/*.json. */
export const AI_FLAG_REASONS = ['wrong_solution', 'outdated_solution', 'should_handoff', 'wrong_language', 'other'] as const;
export type AiFlagReason = (typeof AI_FLAG_REASONS)[number];
/** Итог разбора (экран 8.12 "Разбор ответов AI"): исправлено решение, поднят порог, без изменений. */
export const AI_REVIEW_RESULTS = ['solution_fixed', 'threshold_raised', 'no_change'] as const;
export type AiReviewResult = (typeof AI_REVIEW_RESULTS)[number];
/** Выборка для просмотра первых двух недель пилота (15.6): последние ответы решением за столько дней. */
export const AI_REVIEW_SAMPLE_DAYS = 14;
export const AI_REVIEW_SAMPLE_SIZE = 20;
