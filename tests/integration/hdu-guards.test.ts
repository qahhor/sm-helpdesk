import { afterEach, beforeEach, expect, test } from 'vitest';
import type { StaffActor, SystemActor } from '@/db/with-actor';
import { setLogSinkForTests } from '@/lib/log';
import { anonymizeAccount } from '@/modules/hdu/api/accounts';
import { changeMemberRole, namesOf } from '@/modules/hdu/api/members';
import { addOrgDomain, agentRedactionTerms, chatEnabledOrgIds, contractEndedOrgIds, orgFacts, setOrgSmartup, switchOrganization } from '@/modules/hdu/api/orgs';
import { createPushSecret, disableServer, resealServerSecrets, updatePushSettings } from '@/modules/hdu/api/servers';
import { adminContextByEmail, inviteStaff, resetStaff } from '@/modules/hdu/api/staff-admin';
import { changeStaffRole } from '@/modules/hdu/api/staff-manage';
import { embedMembership } from '@/modules/hdu/core/embed';
import { addMembership, clientSession, staffCtx, verifiedClientFixture } from './helpers/auth';
import { pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// План HDU1, часть Б: проверки прав, входа и гонок модуля hdu (находки К1-К4, К12, Б12, Б14, Б15).

let f: Fixture;
beforeEach(async () => {
  f = await seedTwoOrgs();
  setLogSinkForTests(() => undefined);
});
afterEach(() => setLogSinkForTests(null));

const asSystem = (actor: StaffActor) => actor as unknown as SystemActor;
const stale = (ctx: ReturnType<typeof staffCtx>) => ({ ...ctx, freshAuthAt: new Date(Date.now() - 3600_000) });

test('К1: namesOf проверяет идентификаторы: не uuid и больше 5000 разных дают invalid_input, а не ошибку базы', async () => {
  const actor = f.aAdmin.actor;
  await expect(namesOf(actor, ['not-a-uuid'])).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(namesOf(actor, Array.from({ length: 5001 }, () => crypto.randomUUID()))).rejects.toMatchObject({ code: 'invalid_input' });
  expect((await namesOf(actor, [f.aUser.userId])).get(f.aUser.userId)).toBeTruthy();
  expect(await namesOf(actor, [])).toEqual(new Map());
});

test('К2: консольные функции сотрудников принимают только систему', async () => {
  const admin = asSystem(f.adminStaff.actor);
  await expect(inviteStaff(admin, { email: 'x@smartup.example', name: 'X', role: 'agent_l1' })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(resetStaff(admin, { email: 'x@smartup.example' })).rejects.toMatchObject({ code: 'forbidden' });
});

test('К12: служебные функции отказывают не системе', async () => {
  const admin = asSystem(f.adminStaff.actor);
  await expect(resealServerSecrets(admin)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(agentRedactionTerms(admin, { orgIds: [f.orgA.orgId] })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(contractEndedOrgIds(admin, '2026-01-01')).rejects.toMatchObject({ code: 'forbidden' });
  await expect(chatEnabledOrgIds(admin, [f.orgA.orgId])).rejects.toMatchObject({ code: 'forbidden' });
  await expect(adminContextByEmail(admin, 'admin@smartup.example')).rejects.toMatchObject({ code: 'forbidden' });
  await expect(orgFacts(f.aAdmin.actor as unknown as StaffActor, [f.orgA.orgId])).rejects.toMatchObject({ code: 'forbidden' });
  // Неверный вход системы: invalid_input, а не ошибка разбора.
  const system: SystemActor = { type: 'system', job: 'test' };
  await expect(contractEndedOrgIds(system, 'вчера')).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(orgFacts(system, ['not-a-uuid'])).rejects.toMatchObject({ code: 'invalid_input' });
});

test('К12: действия администратора без свежего входа дают stale_session', async () => {
  const ctx = stale(staffCtx(f.adminStaff));
  await expect(setOrgSmartup(ctx, { orgId: f.orgA.orgId }, [])).rejects.toMatchObject({ code: 'stale_session' });
  await expect(updatePushSettings(ctx, { code: f.server.code, pushUrl: null })).rejects.toMatchObject({ code: 'stale_session' });
  await expect(createPushSecret(ctx, f.server.code)).rejects.toMatchObject({ code: 'stale_session' });
});

test('К12: переключиться в чужую организацию нельзя', async () => {
  await expect(switchOrganization(await clientSession(f.aUser), f.orgB.orgId)).rejects.toMatchObject({ code: 'not_member' });
});

test('К3: одновременная привязка одного домена двум организациям: одна удаётся, вторая domain_taken, не 500', async () => {
  const ctx = staffCtx(f.care);
  const results = await Promise.allSettled([
    addOrgDomain(ctx, { orgId: f.orgA.orgId, domain: 'race.test' }),
    addOrgDomain(ctx, { orgId: f.orgB.orgId, domain: 'race.test' }),
  ]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(results.find((r) => r.status === 'rejected')).toMatchObject({ reason: { code: 'domain_taken' } });
});

test('Б12: роль гостю и участнику группы Telegram сотрудник не выдаёт', async () => {
  const guest = await verifiedClientFixture('guest-role@acme.test', { memberships: 0 });
  await addMembership(guest.userId, f.orgA.orgId, 'client_user', 'guest');
  await expect(changeMemberRole(staffCtx(f.care), { orgId: f.orgA.orgId, userId: guest.userId, role: 'client_admin' })).rejects.toMatchObject({ code: 'invalid_input' });
  expect((await pools.root.query(`select role from hdu_memberships where user_id = $1`, [guest.userId])).rows).toEqual([{ role: 'client_user' }]);
});

test('Б14: гостевое членство виджет не открывает', async () => {
  const guest = await verifiedClientFixture('guest-embed@acme.test', { memberships: 0 });
  await addMembership(guest.userId, f.orgA.orgId, 'client_user', 'guest');
  await pools.root.query(`update hdu_servers set context_key_mode = 'jwks', context_jwks_url = 'https://keys.smartup.example/jwks' where server_id = $1`, [f.server.serverId]);
  expect(await embedMembership(guest.userId, f.orgA.orgId, f.server.serverId)).toBeNull();
  expect(await embedMembership(f.aUser.userId, f.orgA.orgId, f.server.serverId)).toMatchObject({ role: 'client_user' });
});

test('Б15: обезличить сотрудника нельзя кодом staff_account', async () => {
  await expect(anonymizeAccount(staffCtx(f.adminStaff), { userId: f.l1.userId })).rejects.toMatchObject({ code: 'staff_account' });
});

test('Б15: повторное отключение сервера не пишет вторую запись журнала', async () => {
  const ctx = staffCtx(f.adminStaff);
  await disableServer(ctx, f.server.code);
  await disableServer(ctx, f.server.code);
  expect((await pools.root.query(`select count(*)::int as n from hdc_audit_log where action = 'server.disabled' and object_id = $1`, [f.server.code])).rows[0].n).toBe(1);
});

test('Б15: администратор меняет свой признак руководителя линии, но не свою роль', async () => {
  const ctx = staffCtx(f.adminStaff);
  await expect(changeStaffRole(ctx, { userId: f.adminStaff.userId, role: 'admin', isLead: true })).resolves.toBeUndefined();
  await expect(changeStaffRole(ctx, { userId: f.adminStaff.userId, role: 'care', isLead: true })).rejects.toMatchObject({ code: 'forbidden' });
});
