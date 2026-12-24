import 'server-only';
import * as z from 'zod';
import { listUserSessions, revokeSessionsByAdmin } from '../core/sessions';
import { findStaff } from '../core/staff';
import { HduError } from '../error';
import { parseInput, uuidInput } from '../input';
import { describeUserAgent } from '../util';
import { requireStaffRole, type StaffContext } from './session';
import { SESSION_LIST_LIMIT, type SessionView } from './sessions';

// Модуль hdu, слой api: сессии сотрудника в его карточке (план HDC2, 1.4; решение 0658). Администратор видит, где выполнен
// вход, и завершает сессии без блокировки и сброса доступа: потерян ноутбук, вход с незнакомого адреса.

/** Действующий человек из сотрудников: клиент и робот сюда не относятся. */
async function requireStaffTarget(userId: string): Promise<void> {
  const target = await findStaff(userId);
  if (!target || target.role === 'agent_bot') throw new HduError('not_found');
}

export async function listStaffSessions(ctx: StaffContext, userId: unknown): Promise<{ items: SessionView[]; hidden: number }> {
  requireStaffRole(ctx, ['admin']);
  const id = parseInput(uuidInput, userId);
  await requireStaffTarget(id);
  const rows = await listUserSessions(id);
  const items = rows.slice(0, SESSION_LIST_LIMIT).map((row) => ({
    sessionId: row.id,
    ...describeUserAgent(row.userAgent),
    ip: row.ipAddress,
    createdOn: row.createdAt,
    lastSeenOn: row.updatedAt,
    isCurrent: false,
  }));
  return { items, hidden: rows.length - items.length };
}

const revokeInput = z.strictObject({ userId: uuidInput, sessionId: uuidInput.optional() });

/** Завершает одну сессию сотрудника или, без sessionId, все. Свои сессии администратор завершает в своём профиле. */
export async function revokeStaffSessions(ctx: StaffContext, input: unknown): Promise<{ revoked: number }> {
  const actor = requireStaffRole(ctx, ['admin'], { fresh: true });
  const { userId, sessionId } = parseInput(revokeInput, input);
  if (userId === actor.userId) throw new HduError('forbidden');
  await requireStaffTarget(userId);
  const revoked = await revokeSessionsByAdmin(actor, userId, sessionId);
  if (sessionId && revoked === 0) throw new HduError('not_found');
  return { revoked };
}
