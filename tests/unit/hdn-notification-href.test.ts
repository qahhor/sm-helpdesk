import { describe, expect, test } from 'vitest';
import { notificationHref } from '@/app/[locale]/notification-href';
import { NOTIFICATION_KINDS, type NotificationKind } from '@/modules/hdn/schema';

// Куда ведёт уведомление (план HDN1, часть А, К1): одна функция для кабинета клиента и рабочего места. Номер статьи
// не принимается за номер обращения; неизвестное ведёт в список уведомлений.

const row = (kind: NotificationKind, payload: Record<string, string | number> = {}) => ({
  kind,
  ticketNumber: typeof payload.number === 'number' ? payload.number : null,
  payload,
});

describe('клиент', () => {
  test('обращение, идея, привязка Telegram', () => {
    expect(notificationHref(row('ticket_reply', { number: 12 }), 'client')).toBe('/tickets/SUP-12');
    expect(notificationHref(row('idea_status', { idea: 7 }), 'client')).toBe('/ideas/7');
    expect(notificationHref(row('telegram_linked'), 'client')).toBe('/settings');
    expect(notificationHref(row('problem_update', { number: 40 }), 'client')).toBe('/tickets/SUP-40');
  });

  test('без номера и идеи: список уведомлений', () => {
    expect(notificationHref(row('ticket_status'), 'client')).toBe('/notifications');
  });
});

describe('сотрудник', () => {
  test('настройки, идеи, проблемы', () => {
    expect(notificationHref(row('holidays_reminder', { year: 2027 }), 'staff')).toBe('/agent/settings/sla?tab=calendar');
    expect(notificationHref(row('ai_budget'), 'staff')).toBe('/agent/settings/ai');
    expect(notificationHref(row('idea_moderation_due', { count: 3 }), 'staff')).toBe('/agent/ideas?tab=moderation');
    expect(notificationHref(row('idea_cycle'), 'staff')).toBe('/agent/ideas/cycles');
    expect(notificationHref(row('idea_dev_task_closed', { idea: 9 }), 'staff')).toBe('/agent/ideas/9');
    expect(notificationHref(row('problem_dev_task', { problem: 5 }), 'staff')).toBe('/agent/problems/5');
  });

  test('статьи и блоки: номер статьи не номер обращения', () => {
    expect(notificationHref(row('kb_review_requested', { number: 31 }), 'staff')).toBe('/agent/kb/review/31');
    expect(notificationHref(row('kb_review_returned', { number: 31, locale: 'uz' }), 'staff')).toBe('/agent/solutions/31?locale=uz');
    expect(notificationHref(row('kb_feedback_bad', { number: 31 }), 'staff')).toBe('/agent/solutions/31');
    expect(notificationHref(row('kb_comment_pending', { number: 31 }), 'staff')).toBe('/agent/kb/comments');
    const block = '01a27000-0000-7000-8000-000000000001';
    expect(notificationHref(row('kb_block_review_requested', { block, locale: 'en' }), 'staff')).toBe(`/agent/kb/blocks/${block}#block-en`);
    expect(notificationHref(row('kb_block_review_requested', { block: 'не-идентификатор' }), 'staff')).toBe('/agent/notifications');
    // Сбой вебхука (HDW1, Б3): страница адреса; негодный идентификатор: список адресов.
    expect(notificationHref(row('webhook_failing', { webhook: 'CRM', endpoint: block }), 'staff')).toBe(`/agent/settings/webhooks/${block}`);
    expect(notificationHref(row('webhook_failing', { webhook: 'CRM', endpoint: '../x' }), 'staff')).toBe('/agent/settings/webhooks');
  });

  test('обращение по номеру, иначе список', () => {
    expect(notificationHref(row('mention', { number: 12 }), 'staff')).toBe('/agent/tickets/SUP-12');
    expect(notificationHref(row('rule_disabled', { rule: 'x' }), 'staff')).toBe('/agent/notifications');
  });

  test('язык из уведомления только из перечня', () => {
    expect(notificationHref(row('kb_review_returned', { number: 31, locale: 'xx' }), 'staff')).toBe('/agent/solutions/31');
  });
});

test('каждый вид даёт путь внутри своего раздела', () => {
  for (const kind of NOTIFICATION_KINDS) {
    expect(notificationHref(row(kind, { number: 1, idea: 1, problem: 1 }), 'client').startsWith('/')).toBe(true);
    expect(notificationHref(row(kind, { number: 1, idea: 1, problem: 1 }), 'staff').startsWith('/agent/')).toBe(true);
  }
});
