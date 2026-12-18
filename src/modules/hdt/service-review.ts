import { localDay, parsePeriod, type Period } from './metrics-util';

// Сдвигаем календарную дату, а не момент на 24 часа. В календаре SLA бывают дни разной длины.
export function previousDays(before: Date, zone: string, days: number): Period {
  const day = Date.parse(localDay(before, zone));
  const earlier = (n: number) => new Date(day - n * 86_400_000).toISOString().slice(0, 10);
  const period = parsePeriod({ period: 'custom', from: earlier(days), to: earlier(1) }, before, zone);
  if (!period) throw new RangeError('Период сравнения вне календаря');
  return period;
}

export function comparison(period: Period, zone: string, now: Date) {
  return period.to > now ? null : previousDays(period.from, zone, period.days);
}

type Count = { ok: number; total: number };

export function percentageChange(current: Count, previous: Count) {
  if (!current.total || !previous.total) return null;
  return Math.round((current.ok / current.total - previous.ok / previous.total) * 1000) / 10;
}
