import { parseHolidays, DAY_NAME_MAX } from '@/lib/sla-holidays';

export const PRIORITIES = ['p1', 'p2', 'p3', 'p4'] as const;
export type PriorityKey = (typeof PRIORITIES)[number];

/** Срок в минутах полями формы: часы и остаток минут. */
export const hoursAndMinutes = (total: number) => ({ hours: String(Math.floor(total / 60)), minutes: String(total % 60) });

const order = [1, 2, 3, 4, 5, 6, 0] as const;
type Day = typeof order[number];
export type Week = Record<Day, [string, string] | null>;
export type Shift = { day: Day; on: boolean; from: string; to: string };

export function readWeek(week: Week): Shift[] {
  return order.map((day) => ({
    day, on: !!week[day], from: week[day]?.[0] ?? '08:00', to: week[day]?.[1] ?? '20:00',
  }));
}

export function copyWorkdays(rows: Shift[]) {
  const monday = rows.find((d) => d.day === 1);
  if (!monday?.on || !duration(monday)) return rows;
  return rows.map((d) => d.on && d.day >= 2 && d.day <= 5 ? { ...d, from: monday.from, to: monday.to } : d);
}

const validHours = /^([01]\d|2[0-3]):[0-5]\d$/;
const minute = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(-2));

export function duration({ from, to }: Pick<Shift, 'from' | 'to'>) {
  return validHours.test(from) && validHours.test(to) && from < to ? minute(to) - minute(from) : 0;
}

export function weekSummary(rows: Shift[]) {
  const work = rows.filter((d) => d.on);
  const invalid = !work.length || work.some((row) => !duration(row));
  return { count: work.length, minutes: work.reduce((sum, row) => sum + duration(row), 0), invalid };
}

export type Exception = { date: string; special: boolean; from: string; to: string; name: string };
export type DayError = 'duplicate' | 'hours' | 'date' | 'name' | 'list' | 'limit';

export function addException(text: string, year: number, day: Exception): { error: DayError } | { text: string } {
  const parsed = parseHolidays(text, year);
  if (!parsed.ok) return { error: 'list' };
  if (!/^\d{4}-\d\d-\d\d$/.test(day.date) || !parseHolidays(day.date, year).ok) return { error: 'date' };
  if (parsed.dates.includes(day.date) || parsed.special[day.date]) return { error: 'duplicate' };
  if (day.special && !duration(day)) return { error: 'hours' };
  if ((day.special ? Object.keys(parsed.special).length : parsed.dates.length) >= 60) return { error: 'limit' };
  const name = day.name.trim();
  if (name.length > DAY_NAME_MAX || /[,;\r\n]/.test(name) || (!day.special && /^\d{1,2}:\d/.test(name))) return { error: 'name' };
  const line = [day.date, day.special ? day.from + '-' + day.to : '', name].filter(Boolean).join(' ');
  return { text: [text.trimEnd(), line].filter(Boolean).join('\n') };
}

export function exceptions(text: string, year: number) {
  const parsed = parseHolidays(text, year);
  if (!parsed.ok) return null;
  return [...parsed.dates, ...Object.keys(parsed.special)].sort().map((date) => ({
    date, name: parsed.names[date], hours: parsed.special[date]?.join('-'),
  }));
}

export function removeException(text: string, year: number, date: string) {
  if (!parseHolidays(text, year).ok) return text;
  return text.split(/[\r\n,;]+/).map((v) => v.trim()).filter((part) => {
    const item = parseHolidays(part, year);
    return part && item.ok && !item.dates.includes(date) && !item.special[date];
  }).join('\n');
}

export type SlaUi = {
  saved: string;
  edit: string;
  revert: string;
  checking: string;
  previewHint: string;
  categoryHint: string;
  overrides: string;
  weekDays: string;
  weekHours: string;
  start: string;
  end: string;
  off: string;
  copy: string;
  copyHint: string;
  zero: string;
  hours: string;
  day: string;
  kind: string;
  holiday: string;
  special: string;
  name: string;
  optional: string;
  add: string;
  append: string;
  remove: string;
  cancel: string;
  listHint: string;
  format: string;
  errors: Record<DayError, string>;
};
