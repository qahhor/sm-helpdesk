import 'server-only';
import { sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { notifyTx } from '@/modules/hdn/api/notifications';
import { enqueueTx } from '@/modules/hdn/api/outbox';
import type { Locale } from '@/i18n/locales';
import type { ApprovalPolicy } from '../schema';

// Модуль hdk, слой core: уведомления согласования (веха K2, задача 6; ТЗ 18.6 SK1 шаг 4, SK7; решение 19 плана K2,
// решение 0210). Колокольчик в портале всегда, той же транзакцией, что действие; письмо сверх него, только если его
// включило правило пространства (notify_email, по умолчанию выключено: вопрос 8 плана K2 владельцу не отвечен).
// Адресата не уведомляют о собственном действии (решение 0165). В уведомлении только номер статьи, без текста.

export const FLOW_NOTICE_KINDS = [
  'kb_review_requested',
  'kb_review_returned',
  'kb_review_approved',
  'kb_follow_up_requested',
  'kb_schedule_stale',
  'kb_verify_due',
  'kb_verify_escalated',
] as const;
export type FlowNoticeKind = (typeof FLOW_NOTICE_KINDS)[number];
/** Событие письма staff_kb_flow: вид уведомления без приставки kb_. */
type FlowEvent<K = FlowNoticeKind> = K extends `kb_${infer E}` ? E : never;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Куда ведёт уведомление из колокольчика: рецензенту и второму сотруднику страница рецензии (строит поток Г), остальным
 * редактор статьи. Язык версии (если известен) идёт в адрес: рецензент перевода открывает рецензию этого языка, а не
 * оригинала, где он не назначен (проверка K1-K2, F10).
 */
export function flowNoticePath(kind: FlowNoticeKind, number: number, locale?: Locale): string {
  const path = kind === 'kb_review_requested' || kind === 'kb_follow_up_requested' ? `/agent/kb/review/${number}` : `/agent/solutions/${number}`;
  return locale ? `${path}?locale=${locale}` : path;
}

/** Колокольчик (и письмо по правилу пространства) адресатам события, кроме самого актора. Возвращает число адресатов. */
export async function notifyFlowTx(
  tx: Tx,
  notice: { kind: FlowNoticeKind; to: readonly (string | null)[]; actorId: string | null; article: { articleId: string; number: number }; title: string; locale?: Locale },
): Promise<number> {
  const userIds = [...new Set(notice.to)].filter((id): id is string => typeof id === 'string' && UUID.test(id) && id !== notice.actorId);
  if (userIds.length === 0) return 0;
  const rows = await tx.execute<{ policy: ApprovalPolicy | null }>(sql`select app.kb_article_policy(${notice.article.articleId}::uuid) as policy`);
  const email = rows.rows[0]?.policy?.notify_email === true;
  const url = flowNoticePath(notice.kind, notice.article.number, notice.locale);
  for (const userId of userIds) {
    await notifyTx(tx, { userId, kind: notice.kind, payload: { number: notice.article.number, ...(notice.locale ? { locale: notice.locale } : {}) } });
    if (email)
      await enqueueTx(tx, {
        channel: 'email',
        recipient: { kind: 'user', userId },
        template: 'staff_kb_flow',
        settingsPath: '/agent/account',
        payload: { template: 'staff_kb_flow', event: notice.kind.slice(3) as FlowEvent, number: notice.article.number, title: notice.title, url },
      });
  }
  return userIds.length;
}
