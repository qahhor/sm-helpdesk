import { LOCALES } from '@/i18n/locales';
import {
  followUpDueDate, FOLLOW_UP_WORKING_DAYS, KB_DAY_TIME_ZONE, KB_LIST_QUERY_MAX, localDate,
  TRANSLATION_LIST_KINDS, type WorkDays,
} from '@/modules/hdk/api/constants';
import type { MyTasks } from '@/modules/hdk/api/tasks';

export const groups = ['waitingReview', 'blockReviews', 'followUp', 'returned', 'drafts', 'waitingPublish', 'verification', 'outcomes', 'translations'] as const satisfies readonly (keyof MyTasks)[];
export const priorities = ['urgent', 'high', 'normal'] as const;
export const deadlines = ['all', 'overdue', 'today', 'upcoming', 'none'] as const;
export const sorts = ['priority', 'date', 'oldest', 'recent'] as const;
export const states = ['draft', 'in_review', 'approved', 'published', ...TRANSLATION_LIST_KINDS] as const;
export type Query = Record<string, string | string[] | undefined>;

function choice<T extends string>(values: readonly T[], value: Query[string]) {
  return values.find((x) => x === value);
}

export function readFilters(query: Query) {
  return {
    q: typeof query.q === 'string' ? query.q.trim().slice(0, KB_LIST_QUERY_MAX) : '',
    lang: choice(LOCALES, query.lang),
    group: choice(groups, query.group),
    state: choice(states, query.state),
    priority: choice(priorities, query.priority),
    due: choice(deadlines, query.due) ?? 'all',
    sort: choice(sorts, query.sort) ?? 'priority',
  };
}

export type Filters = ReturnType<typeof readFilters>;

export function taskHref(filters: Filters) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value && !(key === 'due' && value === 'all') && !(key === 'sort' && value === 'priority')) params.set(key, value);
  }
  return '/agent/kb/tasks' + (params.size ? '?' + params : '');
}

type Group = keyof MyTasks;
type Row = MyTasks[Group][number];
type Priority = (typeof priorities)[number];
type Deadline = Exclude<Filters['due'], 'all'>;

// Порядок показа, не состояние статьи. Просрочка и передача управляющим независимы.
function rank(group: Group, row: Row, due: Deadline): Priority {
  if (due === 'overdue' || group === 'followUp' || ('escalated' in row && row.escalated)) return 'urgent';
  if (due === 'today' || ['waitingReview', 'blockReviews', 'returned', 'waitingPublish'].includes(group)) return 'high';
  return 'normal';
}

function describe(group: Group, row: Row, today: string, calendar: WorkDays) {
  const since = 'since' in row ? row.since : null;
  const date = 'verifiedUntil' in row ? row.verifiedUntil
    : group === 'followUp' && since ? followUpDueDate(since, FOLLOW_UP_WORKING_DAYS, calendar) : null;
  const due: Deadline = !date ? 'none' : date < today ? 'overdue' : date === today ? 'today' : 'upcoming';
  const priority = rank(group, row, due);
  const number = 'number' in row ? row.number : null;
  const state = 'kind' in row ? row.kind : 'state' in row ? row.state : 'in_review';
  const key = [group, 'reviewId' in row ? row.reviewId : number, row.locale].join(':');
  return { key, group, row, number, since, date, due, priority, state };
}

export type Entry = ReturnType<typeof describe>;

function compare(a: Entry, b: Entry, sort: Filters['sort']) {
  const priority = priorities.indexOf(a.priority) - priorities.indexOf(b.priority);
  const date = (a.date ?? '9999').localeCompare(b.date ?? '9999');
  const age = a.since && b.since ? (a.since.getTime() - b.since.getTime()) * (sort === 'recent' ? -1 : 1)
    : Number(!a.since) - Number(!b.since);
  if (sort === 'recent' || sort === 'oldest') return age || priority || date;
  if (sort === 'date') return date || priority || age;
  return priority || date || age;
}

export function buildInbox(tasks: MyTasks, filters: Filters, now: Date, calendar: WorkDays) {
  const today = localDate(now, KB_DAY_TIME_ZONE);
  const counts = { all: 0, overdue: 0, today: 0, upcoming: 0, none: 0 };
  const entries: Entry[] = [];
  for (const group of groups) {
    if (filters.group && filters.group !== group) continue;
    for (const row of tasks[group]) {
      const entry = describe(group, row, today, calendar);
      if (filters.state && filters.state !== entry.state) continue;
      if (filters.priority && filters.priority !== entry.priority) continue;
      counts.all++;
      counts[entry.due]++;
      if (filters.due === 'all' || filters.due === entry.due) entries.push(entry);
    }
  }
  return { entries: entries.sort((a, b) => compare(a, b, filters.sort)), counts };
}
