import 'server-only';
import * as z from 'zod';
import { type StaffActor, type SystemActor, withActor } from '@/db/with-actor';
import { adminGuards } from '@/modules/hdc/api';
import type { StaffContext } from '@/modules/hdu/api';
import { blockedStaffIds, staffRoster } from '@/modules/hdu/api/automation';
import { HUMAN_STAFF_ROLES } from '@/modules/hdu/pref';
import { countAssignedTx, RELEASE_BATCH, releaseAssignedTx, type ReleaseReason } from '../core/staff-release';
import { HdtError } from '../error';
import { logFailure, requireSystem } from '../guard';
import { parseInput } from '../input';
import { canBeAssignee, QUEUES, type Queue } from '../pref';
import { distributeWaitingChats } from './availability';

// Модуль hdt, слой api: открытые обращения сотрудника, которого заблокировали или перевели на другую роль (HDT2, Б22;
// решение 0678). Состояние и роль берутся из справочника сотрудников, а не из запроса: снять действующего сотрудника с
// обращений его линии этим вызовом нельзя.

const { requireAdmin } = adminGuards(HdtError);
const countInput = z.object({ userId: z.uuid(), role: z.enum(HUMAN_STAFF_ROLES).optional() }).strict();
const releaseInput = z.object({ userId: z.uuid() }).strict();

/** Очереди, исполнителем которых эта роль быть не может. Роли нет (сотрудник заблокирован): все очереди. */
const lostQueues = (role: string | null): Queue[] => QUEUES.filter((queue) => role === null || !canBeAssignee(role, queue));

/** Сколько открытых обращений останется без исполнителя: после блокировки или, с role, после смены роли. */
export async function countStaffTickets(ctx: Pick<StaffContext, 'actor'>, input: unknown): Promise<number> {
  requireAdmin(ctx);
  const { userId, role } = parseInput(countInput, input);
  return withActor(ctx.actor, (tx) => countAssignedTx(tx, userId, lostQueues(role ?? null)));
}

async function release(actor: StaffActor | SystemActor, input: { userIds: readonly string[]; queues: readonly Queue[]; reason: ReleaseReason }): Promise<{ released: number; live: boolean }> {
  const total = { released: 0, live: false };
  for (;;) {
    const step = await withActor(actor, (tx) => releaseAssignedTx(tx, actor, input));
    total.released += step.released;
    total.live ||= step.live;
    if (step.released < RELEASE_BATCH) return total;
  }
}

/**
 * Снять сотрудника с открытых обращений, которые он больше не ведёт: вызывается сразу после блокировки и смены роли.
 * Действующий сотрудник на обращениях своей линии остаётся. Повтор безопасен. Живые чаты распределяются заново.
 */
export async function releaseStaffTickets(ctx: Pick<StaffContext, 'actor'>, input: unknown): Promise<number> {
  requireAdmin(ctx);
  const { userId } = parseInput(releaseInput, input);
  const member = (await staffRoster(userId))[0];
  const done = await release(ctx.actor, { userIds: [userId], queues: lostQueues(member?.role ?? null), reason: member ? 'staff_role' : 'staff_blocked' });
  if (done.live) await distributeWaitingChats({ type: 'system', job: 'chat.assign', wide: 'cross' }).catch(logFailure('chat.distribute_failed', 0));
  return done.released;
}

/**
 * Обращения заблокированных сотрудников (шаг минутной задачи): снятие сразу после блокировки сорвалось, сотрудника
 * заблокировали другим путём или клиент открыл заново решённое им обращение.
 */
export async function releaseBlockedStaffTickets(actor: SystemActor): Promise<number> {
  requireSystem(actor);
  const userIds = await blockedStaffIds();
  if (userIds.length === 0) return 0;
  return (await release(actor, { userIds, queues: QUEUES, reason: 'staff_blocked' })).released;
}
