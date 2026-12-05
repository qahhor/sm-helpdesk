import 'server-only';
import fs from 'node:fs';
import { and, eq } from 'drizzle-orm';
import type { StaffActor } from '@/db/with-actor';
import { withIdentity } from '@/db/with-identity';
import { writeAudit } from '@/modules/hdc/api';
import { authVerification } from '../auth-schema';
import type { StaffRole } from '../pref';

const roles = new Map<string, StaffRole>([
  ['admin@demo-1204.smartuphub.test', 'admin'],
  ['operator@demo-1204.smartuphub.test', 'agent_l1'],
  ['support-l2@demo-1204.smartuphub.test', 'agent_l2'],
  ['care@demo-1204.smartuphub.test', 'care'],
  ['product@demo-1204.smartuphub.test', 'product'],
]);
const durationMs = 96 * 60 * 60 * 1000;
/**
 * Жёсткий срок исключения из FR-ID-09 (решение 0257). После него вход по паролю не открывается при любых
 * переменных окружения: новая дата начала окно не продлевает. После срока код удаляется отдельным запросом.
 */
export const LOCAL_PASSWORD_DEADLINE = Date.parse('2026-12-08T00:00:00.000Z');
const identifier = (sessionId: string) => 'local-demo-password:' + sessionId;

/** Дату задаёт оператор при запуске отдельного локального образа. Перезапуск срок не продлевает, жёсткий срок не сдвигается. */
export function localPasswordWindow(email: string, now: Date): { until: Date; role: StaffRole; userId: string } | null {
  const role = roles.get(email);
  const start = process.env.SMARTUPHUB_LOCAL_PASSWORD_FROM;
  if (!role || !start || process.env.HUB_URL !== 'http://localhost:3210' || process.env.HUB_DOMAIN !== 'localhost' || !fs.existsSync('/.dockerenv')) return null;
  const from = Date.parse(start);
  if (!Number.isFinite(from) || new Date(from).toISOString() !== start) return null;
  const until = Math.min(from + durationMs, LOCAL_PASSWORD_DEADLINE);
  if (now.getTime() < from || now.getTime() >= until) return null;
  try {
    const userId: unknown = JSON.parse(process.env.SMARTUPHUB_LOCAL_PASSWORD_USERS ?? '{}')[email];
    if (typeof userId === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(userId))
      return { until: new Date(until), role, userId };
  } catch { /* Ошибка конфигурации закрывает временный вход. */ }
  return null;
}

/** Допуск и аудит создаются одной транзакцией только для сессии, только что выданной библиотекой по паролю. */
export async function grantLocalPasswordSession(actor: StaffActor, sessionId: string, until: Date, ip: string | null) {
  await withIdentity(actor, async (tx) => {
    await tx.insert(authVerification).values({ identifier: identifier(sessionId), value: actor.userId, expiresAt: until });
    await writeAudit(tx, { action: 'staff.signed_in', objectType: 'staff', objectId: actor.userId, diff: { method: 'local_demo_password', until: until.toISOString() }, ip });
  });
}

export async function hasLocalPasswordSession(actor: StaffActor, sessionId: string, until: Date): Promise<boolean> {
  const rows = await withIdentity(actor, (tx) => tx.select({ id: authVerification.id }).from(authVerification).where(and(
    eq(authVerification.identifier, identifier(sessionId)), eq(authVerification.value, actor.userId), eq(authVerification.expiresAt, until),
  )).limit(1));
  return rows.length === 1;
}
