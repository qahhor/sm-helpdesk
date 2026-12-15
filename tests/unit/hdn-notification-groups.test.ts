import { expect, test } from 'vitest';
import { dayOf, groupNotices, noticeIcon } from '@/app/[locale]/notification-groups';
import { NOTIFICATION_KINDS, type NotificationKind } from '@/modules/hdn/schema';

// Список уведомлений (план HDN1, часть В, У1): свёртка однотипных, значки по видам, деление по дням.

const T1 = '01a27000-0000-7000-8000-000000000001';
const T2 = '01a27000-0000-7000-8000-000000000002';
let seq = 0;
const row = (kind: NotificationKind, ticketId: string | null, unread = true) => ({ notificationId: `n${++seq}`, kind, ticketId, readOn: unread ? null : new Date() });

test('непрочитанные одного обращения и вида сворачиваются в первую (самую новую) строку', () => {
  const rows = [row('ticket_reply', T1), row('ticket_status', T1), row('ticket_reply', T2), row('ticket_reply', T1), row('ticket_reply', T1, false), row('ticket_reply', T1)];
  const groups = groupNotices(rows);
  expect(groups.map((g) => [g.row.notificationId, g.count])).toEqual([
    [rows[0]!.notificationId, 3],
    [rows[1]!.notificationId, 1],
    [rows[2]!.notificationId, 1],
    // Прочитанные не сворачиваются: это история.
    [rows[4]!.notificationId, 1],
  ]);
});

test('уведомления без обращения не сворачиваются', () => {
  const rows = [row('ai_budget', null), row('ai_budget', null)];
  expect(groupNotices(rows).map((g) => g.count)).toEqual([1, 1]);
});

test('значок есть у каждого вида', () => {
  for (const kind of NOTIFICATION_KINDS) expect(['reply', 'status', 'idea', 'time', 'kb', 'system']).toContain(noticeIcon(kind));
  expect(noticeIcon('ticket_reply')).toBe('reply');
  expect(noticeIcon('sla_breach')).toBe('time');
  expect(noticeIcon('idea_status')).toBe('idea');
  expect(noticeIcon('kb_review_requested')).toBe('kb');
  expect(noticeIcon('telegram_linked')).toBe('system');
});

test('день: сегодня, вчера, раньше', () => {
  expect(dayOf(0)).toBe('today');
  expect(dayOf(-1)).toBe('yesterday');
  expect(dayOf(-2)).toBe('earlier');
  // Время из будущего (часы сервера и базы расходятся) считается сегодняшним.
  expect(dayOf(1)).toBe('today');
});
