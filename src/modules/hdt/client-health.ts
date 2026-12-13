// Модуль hdt: признаки клиента, которому нужно внимание (план SQ1, шаг SQ1-6; решение 0426). Считаются только из
// данных за окно, без ручных ярлыков на клиента: ярлык "сложный клиент" не ставится.

/** Окно расчёта, дней. */
export const CLIENT_HEALTH_DAYS = 180;
/** Окно NPS, как у опроса (решение 0421). */
export const CLIENT_HEALTH_NPS_DAYS = 90;

export const CLIENT_FLAGS = ['low_ratings', 'nps_detractor', 'reopened', 'sla_breaches'] as const;
export type ClientFlag = (typeof CLIENT_FLAGS)[number];

/** Пороги признаков. Нарушения сроков считаются при не меньше чем 5 сроках с итогом, иначе 1 из 2 даёт 50%. */
export const CLIENT_THRESHOLDS = { lowRatings: 2, reopened: 3, breachPercent: 20, breachMinDecided: 5 } as const;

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
  };
  return CLIENT_FLAGS.filter((flag) => on[flag]);
}
