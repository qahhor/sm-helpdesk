import { isLocale } from '@/i18n/locales';
import { FLOW_NOTICE_KINDS, type FlowNoticeKind, flowNoticePath } from '@/modules/hdk/api/approval';
import { BLOCK_NOTICE_KINDS, blockNoticePath } from '@/modules/hdk/api/reusable-reviews';
import type { NotificationKind } from '@/modules/hdn/api/notifications';

// Куда ведёт уведомление (план HDN1, часть А, К1): одна функция для кабинета клиента и рабочего места, без языка в
// начале пути. Прежде правило было написано дважды, цепочкой условий в каждом действии открытия. Номер статьи
// (payload.number у уведомлений базы знаний) не принимается за номер обращения.

export type NoticeTarget = { kind: NotificationKind; ticketNumber: number | null; payload: Record<string, string | number> };
export type NoticeAudience = 'client' | 'staff';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const localeOf = (payload: NoticeTarget['payload']) => (typeof payload.locale === 'string' && isLocale(payload.locale) ? payload.locale : undefined);
const positive = (value: unknown): number | null => (typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null);

export function notificationHref(row: NoticeTarget, audience: NoticeAudience): string {
  const { kind, payload } = row;
  const idea = positive(payload.idea);
  const ticket = positive(row.ticketNumber);
  if (audience === 'client') {
    if (kind === 'telegram_linked') return '/settings';
    if (idea) return `/ideas/${idea}`;
    return ticket ? `/tickets/SUP-${ticket}` : '/notifications';
  }
  if (kind === 'holidays_reminder') return '/agent/settings/sla?tab=calendar';
  if (kind === 'ai_budget') return '/agent/settings/ai';
  // Сбой вебхука (HDW1, Б3): на страницу адреса, где журнал доставок и повтор неуспешных.
  if (kind === 'webhook_failing') return typeof payload.endpoint === 'string' && UUID.test(payload.endpoint) ? `/agent/settings/webhooks/${payload.endpoint}` : '/agent/settings/webhooks';
  if (kind === 'care_reminder' && payload.reason === 'care_data') return '/agent/client-care/preview';
  if (kind === 'care_reminder' && payload.reason === 'renewal_due')
    return typeof payload.org === 'string' && UUID.test(payload.org) ? `/agent/client-care/prevention#org-${payload.org}` : '/agent/client-care/prevention';
  if (kind === 'care_reminder' && payload.reason === 'script_conflict') return '/agent/contacts?view=library';
  if (kind === 'care_reminder' && typeof payload.contactId === 'string' && UUID.test(payload.contactId)) return `/agent/contacts?id=${payload.contactId}`;
  if (kind === 'care_reminder' && typeof payload.taskId === 'string' && UUID.test(payload.taskId)) return `/agent/contacts?taskId=${payload.taskId}`;
  if (kind === 'care_reminder') return typeof payload.caseId === 'string' && UUID.test(payload.caseId) ? `/agent/client-care/${payload.caseId}` : '/agent/client-care';
  if (kind === 'client_attention') return typeof payload.org === 'string' && UUID.test(payload.org) ? `/agent/organizations/${payload.org}` : '/agent/metrics/clients';
  if (kind === 'idea_moderation_due') return '/agent/ideas?tab=moderation';
  if (kind === 'idea_cycle') return '/agent/ideas/cycles';
  const problem = positive(payload.problem);
  if (kind === 'problem_dev_task' && problem) return `/agent/problems/${problem}`;
  const article = positive(payload.number);
  if ((FLOW_NOTICE_KINDS as readonly string[]).includes(kind)) return article ? flowNoticePath(kind as FlowNoticeKind, article, localeOf(payload)) : '/agent/notifications';
  if ((BLOCK_NOTICE_KINDS as readonly string[]).includes(kind))
    return typeof payload.block === 'string' && UUID.test(payload.block) ? blockNoticePath(payload.block, localeOf(payload)) : '/agent/notifications';
  if (kind === 'kb_feedback_bad') return article ? `/agent/solutions/${article}` : '/agent/notifications';
  if (kind === 'kb_comment_pending') return '/agent/kb/comments';
  if (idea) return `/agent/ideas/${idea}`;
  return ticket ? `/agent/tickets/SUP-${ticket}` : '/agent/notifications';
}
