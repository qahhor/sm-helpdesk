import { expect, test } from 'vitest';
import { buildInbox, readFilters, taskHref } from '@/app/[locale]/(agent)/agent/kb/tasks/inbox';
import type { MyTasks } from '@/modules/hdk/api/tasks';

const now = new Date('2026-06-04T12:00:00Z');
const calendar = { timeZone: 'Asia/Tashkent', week: { 0: null, 1: {}, 2: {}, 3: {}, 4: {}, 5: {}, 6: null }, holidays: ['2026-06-02'] };
const row = { title: 'Склад', since: new Date('2026-05-29T13:00:00Z'), locale: 'ru', state: 'published' } as const;
const tasks: MyTasks = {
  waitingReview: [], returned: [], waitingPublish: [], outcomes: [], blockReviews: [],
  followUp: [{ ...row, number: 1, reviewId: 'r', step: 1, steps: 1 }],
  drafts: [{ ...row, number: 2, state: 'draft', since: now }],
  translations: [{ title: row.title, number: 1, locale: 'uz', kind: 'missing', changedBlocks: null }],
  verification: [
    { ...row, number: 3, reason: 'expired', verifiedUntil: '2026-06-03', escalated: false },
    { ...row, number: 4, reason: 'manual', verifiedUntil: null, escalated: true },
    { ...row, number: 5, reason: 'release', verifiedUntil: '2026-06-04', escalated: false },
  ],
};
const inbox = (params = {}) => buildInbox(tasks, readFilters(params), now, calendar);

test('uses working days and verification dates, never a draft modification or an escalation as a deadline', () => {
  const { entries, counts } = inbox();
  expect(entries.map((x) => x.number)).toEqual([3, 1, 4, 5, 2, 1]);
  expect(entries[1]?.date).toBe('2026-06-04');
  expect(counts).toEqual({ all: 6, overdue: 1, today: 2, upcoming: 0, none: 3 });
  expect(inbox({ priority: 'urgent', due: 'none' }).entries.map((x) => x.number)).toEqual([4]);
  expect(inbox({ state: 'missing', group: 'translations' }).entries).toHaveLength(1);
  expect(inbox({ sort: 'recent' }).entries[0]?.number).toBe(2);
  expect(inbox({ sort: 'date' }).entries.slice(0, 3).map((x) => x.number)).toEqual([3, 1, 5]);
});

test('keeps only validated task filters when returning from a verification', () => {
  expect(taskHref(readFilters({ q: '  #12  ', lang: 'uz', due: 'today', error: 'forbidden', group: ['drafts'], sort: 'xxx', redirect: '//x' })))
    .toBe('/agent/kb/tasks?q=%2312&lang=uz&due=today');
  expect(taskHref(readFilters({ lang: 'oops', q: ['x'] }))).toBe('/agent/kb/tasks');
});

test('keeps distinct work for one article and ranks reviews, returns and publishing ahead of ordinary drafts', () => {
  const work: MyTasks = {
    ...tasks,
    blockReviews: [{ blockId: 'b', name: 'Абзац', locale: 'ru', step: 2, steps: 2, since: now, reviewId: 'b1' }],
    waitingReview: [{ ...row, number: 8, state: 'in_review', reviewId: 'r1', step: 1, steps: 2 }],
    returned: [{ ...row, state: 'draft', number: 9, openComments: 2 }],
    waitingPublish: [{ ...row, state: 'approved', number: 7 }],
    outcomes: [{ ...row, number: 3 }],
  };
  const result = buildInbox(work, readFilters({ priority: 'high', due: 'none' }), now, calendar);
  expect(result.entries.map((entry) => entry.group)).toEqual(['waitingReview', 'returned', 'waitingPublish', 'blockReviews']);
  const entries = buildInbox(work, readFilters({}), now, calendar).entries;
  expect(new Set(entries.map((entry) => entry.key)).size).toBe(entries.length);
  expect(entries.filter((entry) => entry.number === 3)).toHaveLength(2);
});

test('uses the KB day across midnight, with the next due date ahead of undated tasks', () => {
  const dayBefore = new Date('2026-06-03T18:59:59Z');
  const upcoming = buildInbox(tasks, readFilters({ due: 'upcoming' }), dayBefore, calendar);
  expect(upcoming.entries.map((x) => x.number)).toEqual([1, 5]);
  const justAfter = new Date('2026-06-03T19:00:00Z');
  const current = buildInbox(tasks, readFilters({ due: 'today' }), justAfter, calendar);
  expect(current.entries.map((x) => x.number)).toEqual([1, 5]);
});
