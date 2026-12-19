// Доли считаем по плательщикам. Интервал Уилсона при 95% относится к одной группе.
export function renewalInterval({ due, renewed, pending }: { due: number; renewed: number; pending: number }) {
  if (pending || !due) return null;
  const z = 1.96, p = renewed / due, k = z ** 2 / due;
  const half = Math.sqrt(k * (p * (1 - p) + k / 4));
  return { low: Math.max(0, (p + k / 2 - half) / (1 + k)), high: Math.min(1, (p + k / 2 + half) / (1 + k)) };
}

type Month = { month: string; complete: boolean; all: number; lost: number; warned: number; hits: number };
const aggregate = (rows: Month[]) => {
  let all = 0, lost = 0, warned = 0, hits = 0;
  for (const r of rows) {
    all += r.all;
    lost += r.lost;
    warned += r.warned;
    hits += r.hits;
  }
  return { all, lost, warned, hits, other: all - warned, misses: lost - hits };
};
const index = (s: string) => Number(s.slice(0,4)) * 12 + Number(s.slice(5));
const squared = (n: number, lost: number, p: number) => lost * (1-p) ** 2 + (n-lost) * p ** 2;

/** Проверка целесообразности прогноза. Последние два месяца скрыты при оценке групповых частот.
 * Пороговые значения пилотные. Результат не управляет задачами и не относится к человеку или компании. */
export function assessForecast(history: Month[]) {
  const series = [...history].sort((a,b) => a.month.localeCompare(b.month)).slice(-8);
  if (series.length !== 8 || series.some((r,i) => !r.complete || !r.all ||
    index(r.month) !== index(series[0]!.month) + i || r.hits > Math.min(r.warned,r.lost) ||
    r.all - r.warned < r.lost - r.hits)) return null;
  const train = aggregate(series.slice(0,6)), test = aggregate(series.slice(6));
  if (Math.min(train.warned, train.other) < 30 || Math.min(test.warned, test.other) < 10 ||
    Math.min(train.lost, train.all - train.lost) < 10 || Math.min(test.lost, test.all - test.lost) < 5) return null;
  const estimate = train.hits / train.warned, other = train.misses / train.other;
  const baseline = squared(test.all, test.lost, train.lost / train.all) / test.all;
  const error = (squared(test.warned,test.hits,estimate) + squared(test.other,test.misses,other)) / test.all;
  const deviation = Math.max(Math.abs(test.hits / test.warned - estimate), Math.abs(test.misses / test.other - other));
  return { estimate, error, baseline, deviation, training: train.all, validation: test.all,
    start: series[6]!.month, end: series[7]!.month, passed: estimate > other && error < baseline && deviation <= 0.05 };
}
