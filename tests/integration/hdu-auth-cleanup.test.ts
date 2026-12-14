import { beforeEach, expect, test } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { cleanupAuthRows } from '@/modules/hdu/api/maintenance';
import { asActor, pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// План MR5, пункт А (решение 0501): ночная очистка входа. Сессии и ссылки удаляются через сутки после срока,
// приглашения (принятые, отозванные, истёкшие) через 30 дней: адрес и имя не хранятся бессрочно (ТЗ 14.6). Ждущее
// приглашение и недавние строки остаются. Удалить приглашение может только система и только старое (политика базы).

const system: SystemActor = { type: 'system', job: 'maintenance.cleanup' };
let f: Fixture;
beforeEach(async () => {
  f = await seedTwoOrgs();
});

const invite = async (label: string, columns: { expires: string; accepted?: string; revoked?: string }) =>
  (
    await pools.root.query(
      `insert into hdu_invitations (org_id, email, role, name, token_hash, invited_by, expires_on, accepted_on, revoked_on)
       values ($1, $2, 'client_user', 'Гость', encode(sha256(uuidv7()::text::bytea), 'hex'), $3, now() + $4::interval, now() + $5::interval, now() + $6::interval)
       returning invitation_id`,
      [f.orgA.orgId, `${label}@mr5.test`, f.aAdmin.userId, columns.expires, columns.accepted ?? null, columns.revoked ?? null],
    )
  ).rows[0].invitation_id as string;

test('очистка удаляет приглашения через 30 дней после истечения, принятия или отзыва; ждущие и недавние остаются', async () => {
  const old = {
    expired: await invite('expired', { expires: '-31 days' }),
    accepted: await invite('accepted', { expires: '-20 days', accepted: '-31 days' }),
    revoked: await invite('revoked', { expires: '5 days', revoked: '-31 days' }),
  };
  const fresh = {
    pending: await invite('pending', { expires: '7 days' }),
    expired: await invite('expired-fresh', { expires: '-29 days' }),
    accepted: await invite('accepted-fresh', { expires: '-40 days', accepted: '-29 days' }),
    revoked: await invite('revoked-fresh', { expires: '-40 days', revoked: '-29 days' }),
  };
  const result = await cleanupAuthRows(system);
  expect(result.invitations).toBeGreaterThanOrEqual(3);
  const left = (await pools.root.query(`select invitation_id from hdu_invitations where invitation_id = any($1)`, [[...Object.values(old), ...Object.values(fresh)]])).rows.map((r) => r.invitation_id);
  expect(left.sort()).toEqual(Object.values(fresh).sort());
});

test('сессии и одноразовые значения входа удаляются через сутки после срока', async () => {
  await pools.root.query(`insert into auth.verification (identifier, value, "expiresAt") values ('mr5-old', 'x', now() - interval '25 hours'), ('mr5-new', 'x', now() - interval '1 hour')`);
  await pools.root.query(
    `insert into auth.session (token, "userId", "expiresAt", "createdAt", "updatedAt") values ('mr5-old-session', $1, now() - interval '25 hours', now() - interval '2 days', now()), ('mr5-new-session', $1, now() + interval '1 day', now(), now())`,
    [f.aUser.userId],
  );
  await cleanupAuthRows(system);
  expect((await pools.root.query(`select identifier from auth.verification where identifier like 'mr5-%'`)).rows).toEqual([{ identifier: 'mr5-new' }]);
  expect((await pools.root.query(`select token from auth.session where token like 'mr5-%'`)).rows).toEqual([{ token: 'mr5-new-session' }]);
});

test('приглашение не удаляет сотрудник, а система не удаляет свежее (политика базы)', async () => {
  const fresh = await invite('guard-fresh', { expires: '-1 day' });
  const old = await invite('guard-old', { expires: '-31 days' });
  const deleted = await asActor(pools.auth, f.adminStaff.actor, (c) => c.query(`delete from hdu_invitations where invitation_id = any($1)`, [[fresh, old]]));
  expect(deleted.rowCount).toBe(0);
  const bySystem = await asActor(pools.auth, system, (c) => c.query(`delete from hdu_invitations where invitation_id = any($1)`, [[fresh, old]]));
  expect(bySystem.rowCount).toBe(1);
});

test('очистка идёт пачками: 12 000 просроченных сессий удаляются все, счёт точный, свежая цела (план HDU1, часть Д)', async () => {
  await pools.root.query(
    `insert into auth.session (token, "userId", "expiresAt", "createdAt", "updatedAt")
     select 'hdu1-bulk-' || g, $1, now() - interval '2 days', now() - interval '3 days', now() from generate_series(1, 12000) g`,
    [f.aUser.userId],
  );
  await pools.root.query(`insert into auth.session (token, "userId", "expiresAt", "createdAt", "updatedAt") values ('hdu1-live', $1, now() + interval '1 day', now(), now())`, [f.aUser.userId]);
  const result = await cleanupAuthRows(system);
  expect(result.sessions).toBeGreaterThanOrEqual(12000);
  expect((await pools.root.query(`select token from auth.session where token like 'hdu1-%'`)).rows).toEqual([{ token: 'hdu1-live' }]);
});
