import 'server-only';
import type { SystemActor } from '@/db/with-actor';
import { getOrganization, type StaffContext } from '@/modules/hdu/api';
import { phoneOwner } from '@/modules/hdu/api/channel-senders';
import { markSpamTx, purgeSessionsTx, sessionsOfGuestsTx } from '../core/visitor';
import { HdhError } from '../error';

// Модуль hdh, слой api: посетитель сайта глазами сотрудника (веха C4; план C4, решение 8; C-T4). Имя, телефон и
// страница берутся из сессии посетителя (таблицу читает только система, поэтому сначала проверяется сотрудник).
// Совпадение телефона с пользователем портала - только подсказка "Возможно: ..." с пометкой "личность не подтверждена".

const SYSTEM: SystemActor = { type: 'system', job: 'channel.visitor', wide: 'portal' };

export type SiteVisitor = { name: string; phone: string; page: string | null; hint: { name: string; orgName: string } | null };

function requireStaff(ctx: StaffContext): void {
  if (ctx?.actor?.type !== 'staff') throw new HdhError('forbidden');
}

/** Посетители сайта среди авторов обращений "Неопознанных": по гостю. Автор не гость сайта: его в ответе нет. */
export async function siteVisitors(ctx: StaffContext, guestUserIds: string[]): Promise<Map<string, SiteVisitor>> {
  requireStaff(ctx);
  const sessions = await sessionsOfGuestsTx(SYSTEM, guestUserIds);
  const out = new Map<string, SiteVisitor>();
  for (const [guestId, s] of sessions) {
    const owner = await phoneOwner(s.phone);
    const org = owner ? await getOrganization(ctx, owner.orgId).catch(() => null) : null;
    out.set(guestId, { name: s.name, phone: s.phone, page: s.page, hint: owner && org ? { name: owner.name, orgName: org.name } : null });
  }
  return out;
}

/** "Спам" по обращению посетителя (решение 8 плана C4): новые сессии с его адреса закрыты 30 дней. Не посетитель: false. */
export async function markVisitorSpam(ctx: StaffContext, ticketId: string): Promise<boolean> {
  requireStaff(ctx);
  if (ctx.actor.staffRole === 'product') throw new HdhError('forbidden');
  return markSpamTx(SYSTEM, ticketId, ctx.actor.userId);
}

/** Ночная очистка сессий посетителей (решение 11 плана C4). Только система. */
export async function purgeVisitorSessions(system: SystemActor, now: Date = new Date()): Promise<number> {
  if (system?.type !== 'system') throw new HdhError('forbidden');
  return purgeSessionsTx(system, now);
}
