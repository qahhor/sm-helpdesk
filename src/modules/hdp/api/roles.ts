import 'server-only';
import type { StaffContext } from '@/modules/hdc/api';
import type { StaffActor } from '@/db/with-actor';
import { ANNOUNCEMENT_WRITER_ROLES, PROBLEM_WRITER_ROLES } from '../pref';
import { HdpError } from '../error';

// Права записи модуля hdp одним местом (план HDP1, часть А, К1): проблемы, рассылки, сбои и черновики ведут agent_l2,
// care и admin (FR-KP-03); объявления пишут care и admin (FR-ANN-01). Страницы берут те же функции для показа кнопок.

export const isProblemWriter = (ctx: StaffContext): boolean => ctx.actor.type === 'staff' && (PROBLEM_WRITER_ROLES as readonly string[]).includes(ctx.actor.staffRole);

export const isAnnouncer = (ctx: StaffContext): boolean => ctx.actor.type === 'staff' && (ANNOUNCEMENT_WRITER_ROLES as readonly string[]).includes(ctx.actor.staffRole);

export function requireProblemWriter(ctx: StaffContext): StaffActor {
  if (!isProblemWriter(ctx)) throw new HdpError('forbidden');
  return ctx.actor;
}

export function requireAnnouncer(ctx: StaffContext): StaffActor {
  if (!isAnnouncer(ctx)) throw new HdpError('forbidden');
  return ctx.actor;
}
