import { afterEach, beforeEach, expect, test } from 'vitest';
import { setLogSinkForTests } from '@/lib/log';
import { anonymizeAccount } from '@/modules/hdu/api/accounts';
import { isBlockedByDisabledServer, resolveClient } from '@/modules/hdu/api/orgs';
import { syntheticEmail } from '@/modules/hdu/util';
import { addMembership, clientSession, staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// План HDU1, часть Г: причина "сервер отключён" для клиента (Б1) и обезличивание гостей с адресом человека (Б8).

beforeEach(() => setLogSinkForTests(() => undefined));
afterEach(() => setLogSinkForTests(null));

const serverOf = async (orgId: string) => (await pools.root.query(`select server_id from hdu_organizations where org_id = $1`, [orgId])).rows[0].server_id as string;

test('Г1: отключение сервера закрывает доступ и открытой сессии, экран называет причину', async () => {
  const f = await seedTwoOrgs();
  const session = await clientSession(f.aUser, { activeOrgId: f.orgA.orgId });
  expect(await isBlockedByDisabledServer(f.aUser.userId)).toBe(false);
  await pools.root.query(`update hdu_servers set state = 'passive' where server_id = $1`, [await serverOf(f.orgA.orgId)]);
  expect(await resolveClient(session)).toEqual({ denied: 'no_organization' });
  expect(await isBlockedByDisabledServer(f.aUser.userId)).toBe(true);
  // Отключённое членство или организация причиной "сервер" не считаются.
  await pools.root.query(`update hdu_memberships set state = 'passive' where user_id = $1`, [f.aUser.userId]);
  expect(await isBlockedByDisabledServer(f.aUser.userId)).toBe(false);
});

/** Гость из письма: служебный адрес, адрес отправителя в claimedEmail, имя из поля From, гостевое членство. */
async function guest(orgId: string, address: string, name: string): Promise<string> {
  const id = (
    await pools.root.query(`insert into auth."user" (name, email, "emailVerified", "claimedEmail") values ($1, $2, false, $3) returning id`, [name, syntheticEmail(), address])
  ).rows[0].id as string;
  await addMembership(id, orgId, 'client_user', 'guest');
  return id;
}

test('Г3: обезличивание стирает имя и адрес гостей с адресом человека и гостей, слитых с ним', async () => {
  const f = await seedTwoOrgs();
  await pools.root.query(`update auth."user" set email = 'alisher@acme.test', "emailVerified" = true, name = 'Алишер Каримов' where id = $1`, [f.aUser.userId]);
  const byAddress = await guest(f.orgB.orgId, 'alisher@acme.test', 'Алишер К.');
  const merged = await guest(f.orgB.orgId, 'old-alisher@acme.test', 'Алишер Старый');
  await pools.root.query(`insert into hdu_guest_merges (guest_user_id, user_id) values ($1, $2)`, [merged, f.aUser.userId]);
  const stranger = await guest(f.orgB.orgId, 'stranger@acme.test', 'Чужой Гость');

  await anonymizeAccount(staffCtx(f.adminStaff), { userId: f.aUser.userId });

  const users = async (ids: string[]) =>
    (await pools.root.query(`select id, name, email, "claimedEmail" from auth."user" where id = any($1::uuid[]) order by id`, [ids])).rows;
  for (const row of await users([byAddress, merged])) {
    expect(row.name).toMatch(/^#[0-9a-f]{8}$/);
    expect(row.email).toMatch(/^anon-[0-9a-f-]{36}@anonymized\.invalid$/);
    expect(row.claimedEmail).toBeNull();
  }
  expect((await users([stranger]))[0]).toMatchObject({ name: 'Чужой Гость', claimedEmail: 'stranger@acme.test' });
  const mentions = (await pools.root.query(`select count(*)::int as n from auth."user" where row_to_json("user")::text ilike '%alisher%'`)).rows[0].n;
  expect(mentions).toBe(0);
  expect((await pools.root.query(`select diff->>'guests' as guests from hdc_audit_log where action = 'user.anonymized'`)).rows).toEqual([{ guests: '1' }]);
});
