import { beforeEach, expect, test } from 'vitest';
import { getAuth } from '@/modules/hdu/auth/instance';
import { listStaffSessions, revokeStaffSessions } from '@/modules/hdu/api/staff-sessions';
import { signInStaff } from '@/modules/hdu/api/staff';
import { clientSession, enrolledStaffFixture, newJar, staffCtx, staffWithRole, verifiedClientFixture } from './helpers/auth';
import { pools } from './helpers/db';

// Сессии сотрудника в его карточке (план HDC2, 1.4): видит и завершает администратор со свежим входом.

let staff: { userId: string; email: string; password: string };
let admin: Awaited<ReturnType<typeof staffWithRole>>;
beforeEach(async () => {
  staff = await enrolledStaffFixture(await getAuth(), { role: 'care' });
  admin = await staffWithRole('admin');
  for (const ip of ['203.0.113.51', '203.0.113.52']) await signInStaff({ email: staff.email, password: staff.password }, newJar({ 'x-forwarded-for': ip }).request);
});
const count = async (userId: string) => (await pools.root.query(`select count(*)::int as n from auth.session where "userId" = $1`, [userId])).rows[0].n as number;
const audit = async () => (await pools.root.query(`select actor_id, object_type, object_id, diff from hdc_audit_log where action = 'session.revoked' order by created_on`)).rows;

test('администратор видит сессии сотрудника с адресом, без токена', async () => {
  const { items, hidden } = await listStaffSessions(staffCtx(admin), staff.userId);
  expect(items).toHaveLength(2);
  expect(hidden).toBe(0);
  expect(items.every((item) => item.isCurrent === false)).toBe(true);
  expect(JSON.stringify(items)).not.toMatch(/token/i);
  await expect(listStaffSessions(staffCtx(await staffWithRole('care')), staff.userId)).rejects.toMatchObject({ code: 'forbidden' });
});

test('завершение одной и всех сессий: журнал от имени администратора, чужая сессия не находится', async () => {
  const ctx = staffCtx(admin);
  const [first] = (await listStaffSessions(ctx, staff.userId)).items;
  await expect(revokeStaffSessions({ ...ctx, freshAuthAt: null }, { userId: staff.userId, sessionId: first!.sessionId })).rejects.toMatchObject({ code: 'stale_session' });
  expect(await revokeStaffSessions(ctx, { userId: staff.userId, sessionId: first!.sessionId })).toEqual({ revoked: 1 });
  expect(await count(staff.userId)).toBe(1);
  await expect(revokeStaffSessions(ctx, { userId: staff.userId, sessionId: first!.sessionId })).rejects.toMatchObject({ code: 'not_found' });
  expect(await revokeStaffSessions(ctx, { userId: staff.userId })).toEqual({ revoked: 1 });
  expect(await count(staff.userId)).toBe(0);
  expect(await audit()).toEqual([
    { actor_id: admin.userId, object_type: 'session', object_id: first!.sessionId, diff: { userId: staff.userId } },
    { actor_id: admin.userId, object_type: 'user', object_id: staff.userId, diff: { all: 1 } },
  ]);
});

test('своя карточка и клиент сюда не относятся', async () => {
  const ctx = staffCtx(admin);
  await expect(revokeStaffSessions(ctx, { userId: admin.userId })).rejects.toMatchObject({ code: 'forbidden' });
  const client = await verifiedClientFixture('hdc2-client@acme.test');
  await clientSession({ userId: client.userId });
  await expect(revokeStaffSessions(ctx, { userId: client.userId })).rejects.toMatchObject({ code: 'not_found' });
  await expect(listStaffSessions(ctx, client.userId)).rejects.toMatchObject({ code: 'not_found' });
  expect(await count(client.userId)).toBe(1);
});
