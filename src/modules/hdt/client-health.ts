// Модуль hdt: признаки клиента, которому нужно внимание (план SQ1, шаг SQ1-6; решение 0426). Считаются только из
// данных за окно, без ручных ярлыков на клиента: ярлык "сложный клиент" не ставится.

/** Окно расчёта, дней: стратегия Smartup следит за оттоком помесячно (план ST1, Б1; было 180). */
export const CLIENT_HEALTH_DAYS = 90;
/** Всплеск обращений (план ST1, Б1): последние столько дней против среднего месяца прежних CLIENT_HEALTH_DAYS. */
export const CLIENT_SPIKE_DAYS = 30;
/** Упоминание конкурента ищется в сообщениях клиента за столько дней (план ST1, Б2). */
export const CLIENT_COMPETITOR_DAYS = 30;
/** Слова конкурентов: настройка администратора, список строк (план ST1, Б2). */
export const COMPETITOR_WORDS_SETTING = 'clients.competitor_words';
export const COMPETITOR_WORDS_MAX = 30;
export const COMPETITOR_WORD_MIN = 2;
export const COMPETITOR_WORD_MAX = 40;
/** Окно NPS, как у опроса (решение 0421). */
export const CLIENT_HEALTH_NPS_DAYS = 90;

export const CLIENT_FLAGS = ['low_ratings', 'nps_detractor', 'reopened', 'sla_breaches', 'volume_spike', 'competitor'] as const;
export type ClientFlag = (typeof CLIENT_FLAGS)[number];

/** Пороги признаков. Нарушения сроков считаются при не меньше чем 5 сроках с итогом, иначе 1 из 2 даёт 50%. */
export const CLIENT_THRESHOLDS = { lowRatings: 2, reopened: 3, breachPercent: 20, breachMinDecided: 5, spikeMin: 5, spikeFactor: 2 } as const;

export type ClientHealthStats = {
  created: number;
  urgent: number;
  rated: number;
  csatAverage: number | null;
  low: number;
  reopened: number;
  /** Сроки первого ответа и решения с итогом (соблюдён или нарушен) и нарушенные из них. */
  slaDecided: number;
  slaBreached: number;
  npsAnswers: number;
  npsDetractors: number;
  /** Обращений за последние CLIENT_SPIKE_DAYS дней и за прежние CLIENT_HEALTH_DAYS дней до них. */
  recent: number;
  prior: number;
  /** Обращений, где клиент назвал конкурента из списка, за CLIENT_COMPETITOR_DAYS дней. */
  competitorTickets: number;
};

/** Доля нарушенных сроков, % с одним знаком; null без сроков с итогом. */
export function breachPercent(stats: Pick<ClientHealthStats, 'slaDecided' | 'slaBreached'>): number | null {
  return stats.slaDecided === 0 ? null : Math.round((stats.slaBreached / stats.slaDecided) * 1000) / 10;
}

/** Признаки по порядку CLIENT_FLAGS. */
export function clientFlags(stats: ClientHealthStats): ClientFlag[] {
  const breach = breachPercent(stats);
  const on: Record<ClientFlag, boolean> = {
    low_ratings: stats.low >= CLIENT_THRESHOLDS.lowRatings,
    nps_detractor: stats.npsDetractors > 0,
    reopened: stats.reopened >= CLIENT_THRESHOLDS.reopened,
    sla_breaches: stats.slaDecided >= CLIENT_THRESHOLDS.breachMinDecided && breach !== null && breach > CLIENT_THRESHOLDS.breachPercent,
    volume_spike: isSpike(stats),
    competitor: stats.competitorTickets > 0,
  };
  return CLIENT_FLAGS.filter((flag) => on[flag]);
}

/**
 * Всплеск обращений (стратегия Smartup, 3.5 "всплеск жалоб"; план ST1, Б1): за месяц не меньше spikeMin обращений и
 * не меньше spikeFactor средних месяцев прежнего окна. Без прежних обращений всплеска нет: у нового клиента идёт внедрение.
 */
function isSpike(stats: Pick<ClientHealthStats, 'recent' | 'prior'>): boolean {
  if (stats.prior === 0 || stats.recent < CLIENT_THRESHOLDS.spikeMin) return false;
  const monthlyBefore = stats.prior / (CLIENT_HEALTH_DAYS / CLIENT_SPIKE_DAYS);
  return stats.recent >= CLIENT_THRESHOLDS.spikeFactor * monthlyBefore;
}

/** Список слов конкурентов из настройки: строки от 2 до 40 знаков, без повторов без учёта регистра, не больше 30. */
export function competitorWordsOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const words: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const word = item.trim().replace(/\s+/g, ' ');
    const key = word.toLowerCase();
    if (word.length < COMPETITOR_WORD_MIN || word.length > COMPETITOR_WORD_MAX || seen.has(key)) continue;
    seen.add(key);
    words.push(word);
    if (words.length === COMPETITOR_WORDS_MAX) break;
  }
  return words;
}
