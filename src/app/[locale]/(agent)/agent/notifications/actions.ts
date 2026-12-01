'use server';

import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { isLocale } from '@/i18n/locales';
import { FLOW_NOTICE_KINDS, type FlowNoticeKind, flowNoticePath } from '@/modules/hdk/api/approval';
import { BLOCK_NOTICE_KINDS, blockNoticePath } from '@/modules/hdk/api/reusable-reviews';
import { markRead, openNotification, unreadCount } from '@/modules/hdn/api/notifications';
import { requireStaffActor } from '@/modules/hdu/api';

/** Счётчик колокольчика рабочего места после перехода между страницами (решение 5 вехи M4). */
export async function staffUnreadAction(): Promise<number> {
  const staff = await requireStaffActor();
  return unreadCount(staff.actor);
}

/** Открыть уведомление: отметка прочтения и переход к обращению или к настройке. */
export async function openStaffNotificationAction(formData: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const locale = await getLocale();
  const row = await openNotification(staff.actor, formData.get('id'));
  if (row?.kind === 'holidays_reminder') redirect(`/${locale}/agent/settings/sla`);
  if (row?.kind === 'ai_budget') redirect(`/${locale}/agent/settings/ai`);
  // Идеи (веха M7): сводка модерации ведёт во вкладку "Модерация", уведомление идеи на её карточку.
  if (row?.kind === 'idea_moderation_due') redirect(`/${locale}/agent/ideas?tab=moderation`);
  if (row?.kind === 'idea_cycle') redirect(`/${locale}/agent/ideas/cycles`);
  // Задача разработки известной проблемы (веха M5c, решение 25): на карточку проблемы.
  if (row?.kind === 'problem_dev_task' && typeof row.payload.problem === 'number') redirect(`/${locale}/agent/problems/${row.payload.problem}`);
  // Согласование статьи (веха K2, задача 6): страница рецензии или редактор по номеру статьи.
  if (row && (FLOW_NOTICE_KINDS as readonly string[]).includes(row.kind) && typeof row.payload.number === 'number')
    redirect(`/${locale}${flowNoticePath(row.kind as FlowNoticeKind, row.payload.number, typeof row.payload.locale === 'string' && isLocale(row.payload.locale) ? row.payload.locale : undefined)}`);
  // Согласование блока публичной статьи (W15, строка A2.1): страница блока, раздел языка.
  if (row && (BLOCK_NOTICE_KINDS as readonly string[]).includes(row.kind) && typeof row.payload.block === 'string' && /^[0-9a-f-]{36}$/i.test(row.payload.block))
    redirect(`/${locale}${blockNoticePath(row.payload.block, typeof row.payload.locale === 'string' && isLocale(row.payload.locale) ? row.payload.locale : undefined)}`);
  // Оценки и комментарии читателей (веха K3, поток В): плохая оценка ведёт в редактор статьи, комментарий на проверке
  // в очередь модерации. Без этих строк номер статьи был бы принят за номер обращения.
  if (row?.kind === 'kb_feedback_bad' && typeof row.payload.number === 'number') redirect(`/${locale}/agent/solutions/${row.payload.number}`);
  if (row?.kind === 'kb_comment_pending') redirect(`/${locale}/agent/kb/comments`);
  if (row && typeof row.payload.idea === 'number') redirect(`/${locale}/agent/ideas/${row.payload.idea}`);
  redirect(row?.ticketNumber ? `/${locale}/agent/tickets/SUP-${row.ticketNumber}` : `/${locale}/agent/notifications`);
}

export async function markAllStaffAction(): Promise<void> {
  const staff = await requireStaffActor();
  await markRead(staff.actor, 'all');
  redirect(`/${await getLocale()}/agent/notifications`);
}
