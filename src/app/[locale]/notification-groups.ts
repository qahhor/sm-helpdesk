import type { NotificationKind } from '@/modules/hdn/schema';

// Список уведомлений (план HDN1, часть В, У1): чистые правила без запросов, общие для кабинета и рабочего места.
// Свёртка: непрочитанные одного обращения и одного вида (десять ответов по SUP-12) идут одной строкой "и ещё N";
// открытие строки снимает отметку со всех уведомлений обращения (openNotificationTx). Прочитанные не сворачиваются.

export type NoticeIcon = 'reply' | 'status' | 'idea' | 'time' | 'kb' | 'system';
export type NoticeDay = 'today' | 'yesterday' | 'earlier';

const ICONS: Record<NotificationKind, NoticeIcon> = {
  ticket_created: 'status',
  ticket_reply: 'reply',
  ticket_status: 'status',
  ticket_resolved: 'status',
  waiting_reminder: 'time',
  client_replied: 'reply',
  mention: 'reply',
  sla_breach: 'time',
  sla_soon: 'time',
  pickup_overdue: 'time',
  ticket_assigned: 'status',
  snooze_returned: 'time',
  update_due: 'time',
  holidays_reminder: 'time',
  telegram_linked: 'system',
  rule: 'system',
  rule_disabled: 'system',
  dev_task_closed: 'status',
  csat_low: 'reply',
  rule_paused: 'system',
  idea_published: 'idea',
  idea_declined: 'idea',
  idea_status: 'idea',
  idea_merged: 'idea',
  idea_comment_hidden: 'idea',
  idea_official_reply: 'idea',
  idea_cycle: 'idea',
  idea_moderation_due: 'idea',
  idea_dev_task_closed: 'idea',
  ai_budget: 'system',
  problem_update: 'status',
  problem_dev_task: 'status',
  kb_review_requested: 'kb',
  kb_review_returned: 'kb',
  kb_review_approved: 'kb',
  kb_follow_up_requested: 'kb',
  kb_schedule_stale: 'kb',
  kb_verify_due: 'kb',
  kb_verify_escalated: 'kb',
  kb_block_review_requested: 'kb',
  kb_block_review_returned: 'kb',
  kb_block_review_approved: 'kb',
  kb_feedback_bad: 'kb',
  kb_comment_pending: 'kb',
  missed_call: 'reply',
  webhook_failing: 'system',
  care_reminder: 'system',
  client_attention: 'system',
};

export function noticeIcon(kind: NotificationKind): NoticeIcon {
  return ICONS[kind] ?? 'system';
}

/** Смещение дня уведомления от сегодня в поясе страницы: 0 сегодня, -1 вчера. */
export function dayOf(offset: number): NoticeDay {
  if (offset >= 0) return 'today';
  return offset === -1 ? 'yesterday' : 'earlier';
}

type Groupable = { notificationId: string; kind: NotificationKind; ticketId: string | null; readOn: Date | null };

export function groupNotices<T extends Groupable>(rows: readonly T[]): { row: T; count: number }[] {
  const groups: { row: T; count: number }[] = [];
  const open = new Map<string, { row: T; count: number }>();
  for (const row of rows) {
    const key = row.readOn === null && row.ticketId ? `${row.ticketId}:${row.kind}` : null;
    const group = key ? open.get(key) : undefined;
    if (group) {
      group.count++;
      continue;
    }
    const added = { row, count: 1 };
    groups.push(added);
    if (key) open.set(key, added);
  }
  return groups;
}
