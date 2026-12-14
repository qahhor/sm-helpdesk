import { expect, test } from 'vitest';
import { inviteMember } from '@/modules/hdu/api/invitations';
import { inviteStaffByMail } from '@/modules/hdu/api/staff-manage';
import { acceptInvitationTx } from '@/modules/hdu/core/invitations';
import { provisionFromSmartup } from '@/modules/hdu/core/provision';
import { hashToken } from '@/modules/hdu/tokens';
import { syntheticEmail } from '@/modules/hdu/util';
import { addMembership, buildTestAuth, clientCtx, enrolledStaffFixture, newSmartupUser, staffCtx, verifiedClientFixture } from './helpers/auth';
import { pools } from './helpers/db';
import { memoryMailerPerTest, tokenFrom } from './helpers/mail';
import { seedTwoOrgs } from './isolation/fixture';

// План HDU1, часть А: приглашения без второй учётной записи и без тупиков, полный журнал, вход через отключённый сервер.

const box = memoryMailerPerTest();

/** Участник Smartup: служебный адрес, неподтверждённый email, настоящий адрес (если есть) в claimedEmail. */
async function smartupMember(orgId: string, claimedEmail: string | null): Promise<string> {
  const userId = (
    await pools.root.query(`insert into auth."user" (name, email, "emailVerified", "claimedEmail") values ('Smartup', $1, false, $2) returning id`, [
      syntheticEmail(),
      claimedEmail,
    ])
  ).rows[0].id as string;
  await addMembership(userId, orgId, 'client_user', 'smartup');
  return userId;
}

const usersWithEmail = async (email: string) => (await pools.root.query(`select id from auth."user" where email = $1`, [email])).rows.map((r) => r.id);

test('А1: участника Smartup с тем же адресом в claimedEmail пригласить нельзя (already_member)', async () => {
  const f = await seedTwoOrgs();
  await smartupMember(f.orgA.orgId, 'su@acme.test');
  await expect(inviteMember({ ctx: await clientCtx(f.aAdmin) }, { email: 'su@acme.test', role: 'client_user', locale: 'ru' })).rejects.toMatchObject({
    code: 'already_member',
  });
  expect(box.mailer.sent).toEqual([]);
});

test('А1: участник Smartup принимает приглашение в своей сессии без второй учётной записи', async () => {
  const f = await seedTwoOrgs();
  for (const [email, claimed] of [
    ['claimed@acme.test', 'claimed@acme.test'],
    ['noclaim@acme.test', null],
  ] as const) {
    const userId = await smartupMember(f.orgA.orgId, claimed);
    const before = box.mailer.sent.length;
    await inviteMember({ ctx: await clientCtx(f.bAdmin) }, { email, role: 'client_admin', locale: 'ru' });
    const result = await acceptInvitationTx(hashToken(tokenFrom(box.mailer.sent[before])), 'Новый', userId);
    expect(result, email).toMatchObject({ userId, orgId: f.orgB.orgId, created: false, signIn: false });
    expect(await usersWithEmail(email), email).toEqual([userId]);
    const user = (await pools.root.query(`select "emailVerified", "claimedEmail" from auth."user" where id = $1`, [userId])).rows[0];
    expect(user, email).toEqual({ emailVerified: true, claimedEmail: null });
    expect((await pools.root.query(`select role, source from hdu_memberships where org_id = $1 and user_id = $2`, [f.orgB.orgId, userId])).rows, email).toEqual([
      { role: 'client_admin', source: 'invite' },
    ]);
  }
});

test('А1: без сессии участник Smartup с этим адресом получает просьбу войти, новой учётной записи нет', async () => {
  const f = await seedTwoOrgs();
  await smartupMember(f.orgA.orgId, 'nosession@acme.test');
  await inviteMember({ ctx: await clientCtx(f.bAdmin) }, { email: 'nosession@acme.test', role: 'client_user', locale: 'ru' });
  expect(await acceptInvitationTx(hashToken(tokenFrom(box.mailer.sent[0])), 'Новый', null)).toBe('sign_in_required');
  expect(await usersWithEmail('nosession@acme.test')).toEqual([]);
});

test('А1: вошедший клиент с подтверждённым другим адресом по-прежнему получает wrong_account', async () => {
  const f = await seedTwoOrgs();
  const other = await verifiedClientFixture('other@acme.test', { orgId: f.orgA.orgId });
  await verifiedClientFixture('target@acme.test', { orgId: f.orgA.orgId });
  await inviteMember({ ctx: await clientCtx(f.bAdmin) }, { email: 'target@acme.test', role: 'client_user', locale: 'ru' });
  expect(await acceptInvitationTx(hashToken(tokenFrom(box.mailer.sent[0])), 'x', other.userId)).toBe('wrong_account');
});

test('А2: приглашение на адрес с отключённым членством отклоняется при создании (member_disabled), письма нет', async () => {
  const f = await seedTwoOrgs();
  const gone = await verifiedClientFixture('gone2@acme.test', { orgId: f.orgA.orgId });
  await pools.root.query(`update hdu_memberships set state = 'passive' where user_id = $1`, [gone.userId]);
  const smartup = await smartupMember(f.orgA.orgId, 'gone-su@acme.test');
  await pools.root.query(`update hdu_memberships set state = 'passive' where user_id = $1`, [smartup]);
  const ctx = await clientCtx(f.aAdmin);
  for (const email of ['gone2@acme.test', 'gone-su@acme.test'])
    await expect(inviteMember({ ctx }, { email, role: 'client_user', locale: 'ru' }), email).rejects.toMatchObject({ code: 'member_disabled' });
  expect(box.mailer.sent).toEqual([]);
  // В другую организацию приглашать можно: отключение действует только в своей.
  await expect(inviteMember({ ctx: await clientCtx(f.bAdmin) }, { email: 'gone2@acme.test', role: 'client_user', locale: 'ru' })).resolves.toBeDefined();
});

test('А2: приглашение клиента на адрес сотрудника и сотрудника на адрес клиента отклоняются при создании (email_taken)', async () => {
  const f = await seedTwoOrgs();
  const { auth } = await buildTestAuth();
  const staff = await enrolledStaffFixture(auth, { role: 'agent_l1' });
  await expect(inviteMember({ ctx: await clientCtx(f.aAdmin) }, { email: staff.email, role: 'client_user', locale: 'ru' })).rejects.toMatchObject({
    code: 'email_taken',
  });
  await verifiedClientFixture('client-only@acme.test', { orgId: f.orgA.orgId });
  await expect(
    inviteStaffByMail(staffCtx(f.adminStaff), { email: 'client-only@acme.test', name: 'Клиент', role: 'agent_l1', locale: 'ru' }),
  ).rejects.toMatchObject({ code: 'email_taken' });
  expect(box.mailer.sent).toEqual([]);
});

test('А3: новое приглашение на тот же адрес пишет отзыв прежнего в журнал', async () => {
  const f = await seedTwoOrgs();
  const ctx = await clientCtx(f.aAdmin);
  const first = await inviteMember({ ctx }, { email: 'again@acme.test', role: 'client_user', locale: 'ru' });
  await inviteMember({ ctx }, { email: 'again@acme.test', role: 'client_admin', locale: 'ru' });
  expect((await pools.root.query(`select action, diff from hdc_audit_log where object_id = $1 order by audit_id`, [first.invitationId])).rows).toEqual([
    { action: 'invitation.created', diff: { role: 'client_user' } },
    { action: 'invitation.revoked', diff: { reason: 'replaced' } },
  ]);
});

test('А3: принятие при уже действующем членстве с другой ролью отмечает в журнале, что роль не применена', async () => {
  const f = await seedTwoOrgs();
  const member = await verifiedClientFixture('race@acme.test', { memberships: 0 });
  const { invitationId } = await inviteMember({ ctx: await clientCtx(f.aAdmin) }, { email: 'race@acme.test', role: 'client_admin', locale: 'ru' });
  // Членство появилось между приглашением и принятием (например, вход через Smartup).
  await addMembership(member.userId, f.orgA.orgId, 'client_user', 'smartup');
  await acceptInvitationTx(hashToken(tokenFrom(box.mailer.sent[0])), 'x', member.userId);
  expect((await pools.root.query(`select diff from hdc_audit_log where object_id = $1 and action = 'invitation.accepted'`, [invitationId])).rows).toEqual([
    { diff: { roleIgnored: 'client_admin' } },
  ]);
  expect((await pools.root.query(`select role from hdu_memberships where user_id = $1`, [member.userId])).rows).toEqual([{ role: 'client_user' }]);
});

test('А4: вход через отключённый сервер не создаёт организацию и членство', async () => {
  const { server, user } = await newSmartupUser();
  await pools.root.query(`update hdu_servers set state = 'passive' where server_id = $1`, [server.serverId]);
  expect(await provisionFromSmartup(user.id, server.code, { id: '1', name: 'Алишер', companyId: '901', companyName: 'Отключённый' })).toEqual({
    failed: 'invalid_claims',
  });
  expect((await pools.root.query(`select 1 from hdu_organizations where server_id = $1`, [server.serverId])).rowCount).toBe(0);
  expect((await pools.root.query(`select 1 from hdu_memberships where user_id = $1`, [user.id])).rowCount).toBe(0);
});
