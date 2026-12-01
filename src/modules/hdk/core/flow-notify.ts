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
  const asked = [...new Set(notice.to)].filter((id): id is string => typeof id === 'string' && UUID.test(id) && id !== notice.actorId);
  if (asked.length === 0) return 0;
  // Доступ адресата сверяется в момент события (W15, строка A2.2; долг K2 B10): автор версии или второй сотрудник,
  // у которого после переноса статьи или смены роли нет уровня 1 в её пространстве, не получает ни колокольчика, ни
  // письма с названием статьи.
  const rows = await tx.execute<{ policy: ApprovalPolicy | null; allowed: string[] | null }>(sql`
    select app.kb_article_policy(a.article_id) as policy,
           array(select u::text from unnest(${`{${asked.join(',')}}`}::uuid[]) as u where app.kb_user_level(a.space_id, u) >= 1) as allowed
      from hdk_articles a where a.article_id = ${notice.article.articleId}::uuid`);
  const allowed = new Set(rows.rows[0]?.allowed ?? []);
  const userIds = asked.filter((id) => allowed.has(id));
  if (userIds.length === 0) return 0;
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

/**
 * Можно ли сейчас отправить получателю письмо согласования, которое ждало в очереди (W15, строка A2.2): у него всё ещё
 * есть уровень 1 в пространстве статьи. Статьи нет или номера в письме нет: нельзя. Читает система.
 */
export async function flowMailAllowedTx(tx: Tx, input: { userId: string; payload: Record<string, unknown> }): Promise<boolean> {
  const number = input.payload.number;
  if (typeof number !== 'number' || !Number.isSafeInteger(number) || !UUID.test(input.userId)) return false;
  const rows = await tx.execute<{ ok: boolean }>(sql`
    select app.kb_user_level(a.space_id, ${input.userId}::uuid) >= 1 as ok from hdk_articles a where a.number = ${number}`);
  return rows.rows[0]?.ok === true;
}
