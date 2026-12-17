// Модуль hda, слой pref: цели, итоги, модели, цены и сроки вызова модели (план M5, задача 5, решения 2, 3, 13).

/**
 * Цели вызова модели: M5 (решение 2), перевод идей M7 (решение 11) и цели M5b: ответ и разбор первой линии одним
 * вызовом (first_line), только разбор (triage), перевод сообщения клиента (message_translation), благодарность (thanks).
 * M5c: перевод публичного текста известной проблемы и рассылки (problem_translation) и объявления
 * (announcement_translation), написанного сотрудником. K5: проверка качества статьи (kb_quality) и черновик статьи с
 * Claude (kb_article_draft). CMP1-1 (решение 0350): сводка переписки для сотрудника (ticket_summary) и перевод ответа
 * агента на язык клиента (reply_translation).
 */
export const AI_PURPOSES = ['solution_draft', 'translation', 'idea_translation', 'idea_explanation', 'first_line', 'triage', 'message_translation', 'thanks', 'problem_translation', 'announcement_translation', 'candidate', 'kb_answer', 'kb_answer_public', 'kb_quality', 'kb_article_draft', 'kb_release_draft', 'ticket_summary', 'reply_translation', 'free_answer', 'ui_translation'] as const;
export type AiPurpose = (typeof AI_PURPOSES)[number];

/**
 * Итог вызова: ok (ответ прошёл схему), invalid_response (ответ пришёл, но не прошёл разбор или схему), failed (нет
 * ответа: сеть, срок, ошибка API), limited (предел исчерпан, модель не вызывалась), repeated (тот же вход в той же
 * организации за 24 часа, модель не вызывалась: план M5b, решение 12).
 */
export const AI_OUTCOMES = ['ok', 'invalid_response', 'failed', 'limited', 'repeated'] as const;
export type AiOutcome = (typeof AI_OUTCOMES)[number];

/** Модель быстрая (черновики, переводы, разбор) или качественная (ответ первой линии). */
export const AI_TIERS = ['fast', 'quality'] as const;
export type AiTier = (typeof AI_TIERS)[number];

/**
 * Решение кода по вызову (колонка hda_runs.decision): ответ решением, уточняющий вопрос, передача; у кандидата
 * skipped (модель не уверена, кандидата нет; веха M5c, решение 27).
 */
export const AI_DECISIONS = ['answer', 'clarify', 'handoff', 'skipped'] as const;
export type AiDecision = (typeof AI_DECISIONS)[number];

/**
 * Причины передачи сотруднику (FR-AI-14, план M5b, решение 13): перечень ТЗ и два уточнения обязательной передачи
 * FR-AI-06: no_text (обращение без текста) и language (язык не из языков портала).
 */
export const AI_HANDOFF_REASONS = [
  'customer_request',
  'not_helped',
  'no_solution',
  'restricted_topic',
  'p1',
  'low_confidence',
  'reply_limit',
  'ai_failure',
  'ai_disabled',
  'ai_limit',
  'no_text',
  'language',
  // M5c (решения 22, 23): ответ известной проблемой и сообщение о сбое, затем передача.
  'known_problem',
  'outage',
  // HDA1 (решение 0564): публичный ответ сотрудника останавливает помощника, сообщения клиенту нет.
  'staff_replied',
] as const;
export type AiHandoffReason = (typeof AI_HANDOFF_REASONS)[number];

/** Закрытый список моделей для настройки ai.models (план M5b, решение 1). */
export const AI_MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'] as const;
export type AiModel = (typeof AI_MODELS)[number];

/** Уровень модели по цели вызова: качественная у ответа первой линии (решение 1) и у проверки качества статьи (K5). */
export const PURPOSE_TIER: Readonly<Record<AiPurpose, AiTier>> = {
  solution_draft: 'fast',
  translation: 'fast',
  idea_translation: 'fast',
  // Черновик объяснения выбора идеи месяца (план MR3, задача З): своя цель, прежде шёл как idea_translation.
  idea_explanation: 'fast',
  first_line: 'quality',
  triage: 'fast',
  message_translation: 'fast',
  thanks: 'fast',
  problem_translation: 'fast',
  announcement_translation: 'fast',
  // Кандидат в решение (веха M5c, решение 26): черновик всё равно проверяет человек.
  candidate: 'fast',
  // Ответ по справке клиенту и посетителю (веха K4, задача 0; решение ТЗ 51): модель только выбирает блоки статей.
  kb_answer: 'fast',
  kb_answer_public: 'fast',
  // Веха K5, задача 0 (решения 11 и 17 плана K5): проверка качества разбирает текст и вызывается редко, по кнопке
  // автора; черновик статьи всё равно проверяет человек.
  kb_quality: 'quality',
  kb_article_draft: 'fast',
  kb_release_draft: 'fast',
  // Помощник агента (CMP1-1, решение 0350): сводку и перевод проверяет сотрудник, вызов по кнопке.
  ticket_summary: 'fast',
  reply_translation: 'fast',
  // Свободный ответ по источникам (решение 0450, HG1): текст пишет модель, поэтому качественная, как у первой линии.
  free_answer: 'quality',
  // Предварительный перевод строк интерфейса командой консоли (FR-I18N-10, решение 0161; HDA1, часть В): черновик
  // вычитывает человек, как перевод решения.
  ui_translation: 'fast',
};

/** Модель уровня, если ни настройка, ни окружение её не задали (решение 1, раздел 9.2 ТЗ). */
export const TIER_DEFAULT_MODEL: Readonly<Record<AiTier, AiModel>> = { fast: 'claude-haiku-5-5', quality: 'claude-sonnet-5-5' };

/**
 * Модель цели: настройка ai.models (только из закрытого списка), затем переменная окружения уровня, затем модель уровня
 * по умолчанию. Настройка сильнее окружения (решение 1).
 */
export function modelForPurpose(purpose: AiPurpose, setting: Partial<Record<string, unknown>>, envModels: Partial<Record<AiTier, string>>): string {
  const chosen = setting[purpose];
  if (typeof chosen === 'string' && (AI_MODELS as readonly string[]).includes(chosen)) return chosen;
  const tier = PURPOSE_TIER[purpose];
  return envModels[tier] ?? TIER_DEFAULT_MODEL[tier];
}

/** Модели с запасным путём сервера при отказе (решение 3): у Haiku его нет. */
export const SERVER_FALLBACK_MODELS: readonly string[] = ['claude-opus-5-5', 'claude-sonnet-5-5'];
export const SERVER_FALLBACK_BETA = 'server-side-fallback-2026-07-01';

/** Суточный предел вызовов на черновики и переводы вместе (решение 13, поправка 101), настройка администратора. */
export const AI_DAILY_LIMIT_SETTING = 'ai.daily_limit';
export const AI_DAILY_LIMIT_DEFAULT = 300;
export const AI_DAILY_LIMIT_MAX = 10_000;
/** Сутки предела считаются по времени поддержки (Ташкент). */
export const AI_DAY_TIME_ZONE = 'Asia/Tashkent';

/** Срок ответа модели. Задача фонового процесса повторит вызов, страница покажет состояние. */
export const AI_TIMEOUT_MS = 60_000;
/** Срок ответа модели первой линии и разбора: 60 секунд FR-AI-01 держатся с запасом (план M5b, решение 5). */
export const AI_FIRST_LINE_TIMEOUT_MS = 25_000;
/** Ответ API длиннее этого не дочитывается: ответ модели ограничен max_tokens. */
export const AI_RESPONSE_MAX_BYTES = 256 * 1024;
/**
 * Вход модели обрезается (проверка на AI-инъекции, пункт 5): переписка закрытого обращения и текст решения не
 * длиннее этого числа знаков. Длинная переписка теряет конец, а не начало: проблема описана в начале.
 */
export const AI_INPUT_MAX_CHARS = 8000;

/**
 * Цена за миллион токенов входа и выхода в долларах по модели (план M5b, решение 2; FR-MET-06). Стоимость считается по
 * модели из ответа API: при запасном пути сервера цену даёт модель, которая ответила. У Haiku цена до 100 тысяч токенов
 * входа: вход первой линии меньше. Сверяются с прайсом при первом вызове с ключом.
 */
export const AI_PRICE_PER_MTOK: Readonly<Record<AiModel, { input: number; output: number; cacheRead: number }>> = {
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01 },
};
/** Запись кеша подсказки на 5 минут: 1,25 цены входа (HDA2, М8, документация API). */
export const AI_CACHE_WRITE_FACTOR = 1.25;

/**
 * Цели с кешем системной подсказки (HDA2, М8, ответ владельца на вопрос 8): частые вызовы с одинаковой подсказкой, где
 * запись кеша окупается чтением в пределах 5 минут. Редкие цели без кеша: запись стоит дороже входа.
 */
export const AI_CACHED_PURPOSES: readonly AiPurpose[] = ['first_line', 'triage', 'thanks', 'free_answer', 'message_translation'];
/** Классификаторы без рассуждения (HDA2, М9): малый предел токенов, рассуждение оплачивается как выход и обрезает ответ. */
export const AI_NO_THINKING_PURPOSES: readonly AiPurpose[] = ['triage', 'thanks'];

/**
 * Сколько отказов по бюджету за час задача ai.budget считает исчерпанным бюджетом, если расход уже от 80% (HDA2, Б2,
 * решение 0568): остаток меньше оценки вызова, и без отключения помощник назначался бы и тут же передавал обращение.
 */
export const AI_BUDGET_REFUSALS_TO_CUT = 3;
