// Модуль hda, слой pref: кандидаты в решения.

// --- Кандидаты в решения (веха M5c, задачи 9 и 10, решения 26-29) ---

export const CANDIDATE_STATUSES = ['new', 'accepted', 'merged', 'rejected'] as const;
export type CandidateStatus = (typeof CANDIDATE_STATUSES)[number];
export const CANDIDATE_REJECT_REASONS = ['duplicate', 'too_specific', 'not_a_solution', 'wrong_data', 'other'] as const;
export type CandidateRejectReason = (typeof CANDIDATE_REJECT_REASONS)[number];

/** Настройки кандидатов в hdc_settings: выключатель, дневной предел вызовов, пороги склейки (решения 26, 28). */
export const CANDIDATE_SETTINGS = {
  enabled: 'candidates.enabled',
  dailyLimit: 'candidates.daily_limit',
  publishedSimilarity: 'candidates.published_similarity',
  mergeSimilarity: 'candidates.merge_similarity',
} as const;
export const CANDIDATE_DEFAULTS = { enabled: true, dailyLimit: 50, publishedSimilarity: 0.88, mergeSimilarity: 0.85 } as const;
/** Обращения, закрытые за столько суток, обход берёт в кандидаты (решение 26). */
export const CANDIDATE_LOOKBACK_DAYS = 7;
/** Отклонённый кандидат возвращается в очередь, когда новых источников стало столько (FR-CAND-05). */
export const CANDIDATE_RETURN_SOURCES = 5;
/** Попыток получить вектор, после которых кандидат создаётся без склейки (решение 28). */
export const CANDIDATE_VECTOR_ATTEMPTS = 3;
/** Итоги закрытия, из которых растут кандидаты (решение 26). */
export const CANDIDATE_RESOLUTIONS = ['solved', 'workaround'] as const;
