import { dayNumber } from '@/i18n/format';
import { TIME_ZONE } from '@/i18n/locales';
import { HOUR, type CareCase } from './client-care';

type Action = { on: Date; kind: string };
type Review = {
  due: Date;
  actual: Date | null;
  days: number;
  state: 'waiting' | 'today' | 'overdue' | 'cancelled' | 'missed' | 'onTime' | 'late';
  index: number | null;
};

// Журнал в порядке событий. Срок проверки начинается при выполнении, первая
// попытка после срока засчитывается один раз. Переназначение не меняет срок.
export function reviewWindows(events: readonly Action[], now: Date) {
  const reviews: Review[] = [];
  let due: Date | null = null;
  for (const [index, e] of events.entries()) {
    if (e.on > now) break;
    if (e.kind === 'done') {
      due = new Date(e.on.getTime() + 168 * HOUR);
      continue;
    }
    if (!due) continue;
    const check = ['attempt', 'repeat', 'confirm'].includes(e.kind);
    if (!check && e.kind !== 'signal' && e.kind !== 'exception') continue;
    if (e.on < due) {
      if (e.kind === 'attempt' || e.kind === 'confirm') continue;
      reviews.push({ due, actual: null, days: 0, state: 'cancelled', index: null });
    } else {
      const days = dayNumber(e.on, TIME_ZONE) - dayNumber(due, TIME_ZONE);
      reviews.push({
        due,
        actual: check ? e.on : null,
        days,
        state: !check ? 'missed' : days ? 'late' : 'onTime',
        index: check ? index : null,
      });
    }
    due = null;
  }
  if (due) {
    const days = Math.max(0, dayNumber(now, TIME_ZONE) - dayNumber(due, TIME_ZONE));
    reviews.push({ due, actual: null, days, state: due > now ? 'waiting' : days ? 'overdue' : 'today', index: null });
  }
  return reviews;
}

type Timing = Pick<CareCase, 'detectedOn' | 'contactDueOn' | 'contactedOn' | 'closedOn'>;
export function caseDeadlines(row: Timing, events: readonly Action[], now: Date) {
  const due = row.contactDueOn;
  const actual = row.contactedOn && row.contactedOn <= now ? row.contactedOn : null;
  const closed = row.closedOn && row.closedOn <= now ? row.closedOn : null;
  const elapsed = actual ? Math.floor((+actual - +row.detectedOn) / 60000) : null;
  const late = Math.max(0, Math.ceil((+(actual ?? closed ?? now) - +due) / 60000));
  const state = actual ? (late ? 'late' : 'onTime') : late ? 'missed' : closed ? 'noContact' : 'waiting';
  return { contact: { due, actual, elapsed, late, state }, reviews: reviewWindows(events, now) };
}
