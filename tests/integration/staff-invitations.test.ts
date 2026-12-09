import { expect, test } from 'vitest';
import { getAuth } from '@/modules/hdu/auth/instance';
import { describeStaffInvitation } from '@/modules/hdu/api/staff';
import { inviteStaffByMail, listStaffInvitations, resendStaffInvitation, resetStaffByMail, revokeStaffInvitation } from '@/modules/hdu/api/staff-manage';
import { enrolledStaffFixture, staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { memoryMailerPerTest, tokenFrom } from './helpers/mail';
import { seedTwoOrgs } from './isolation/fixture';

// Отзыв и повторная отправка приглашения сотрудника (аудит 06.12.2026, Н5, решение 0318): только admin со свежим
// входом, запись журнала в той же транзакции, старая ссылка после отзыва и повтора не работает.

const box = memoryMailerPerTest();

const invite = async (ctx: ReturnType<typeof staffCtx>, email: string) => {
  await inviteStaffByMail(ctx, { email, name: 'Новый', role: 'agent_l1', locale: 'ru' });
  const mail = box.mailer.sent.at(-1);
  const row = (await listStaffInvitations(ctx)).find((i) => i.email === email);
  if (!mail || !row) throw new Error('Приглашения нет');
  return { token: tokenFrom(mail), invitationId: row.invitationId };
};

test('администратор отзывает приглашение: ссылка не работает, из списка ушло, строка журнала', async () => {
  const f = await seedTwoOrgs();
  const ctx = staffCtx(f.adminStaff);
  const { token, invitationId } = await invite(ctx, 'wrong@smartup.example');
  expect(await describeStaffInvitation(token)).not.toBeNull();
  await revokeStaffInvitation(ctx, { invitationId });
  expect(await describeStaffInvitation(token)).toBeNull();
  expect(await listStaffInvitations(ctx)).toEqual([]);
  const audit = (await pools.root.query(`select actor_id, object_type, object_id from hdc_audit_log where action = 'invitation.revoked'`)).rows;
  expect(audit).toEqual([{ actor_id: f.adminStaff.userId, object_type: 'invitation', object_id: invitationId }]);
  // Повторный отзыв того же: not_found, журнал не растёт.
  await expect(revokeStaffInvitation(ctx, { invitationId })).rejects.toMatchObject({ code: 'not_found' });
  expect((await pools.root.query(`select 1 from hdc_audit_log where action = 'invitation.revoked'`)).rowCount).toBe(1);
});

test('повторная отправка: новая ссылка письмом и новый срок, прежняя ссылка не работает', async () => {
  const f = await seedTwoOrgs();
  const ctx = staffCtx(f.adminStaff);
  const first = await invite(ctx, 'late@smartup.example');
  await pools.root.query(`update hdu_invitations set expires_on = now() + interval '1 hour' where invitation_id = $1`, [first.invitationId]);
  const sent = box.mailer.sent.length;
  expect(await resendStaffInvitation(ctx, { invitationId: first.invitationId, locale: 'uz' })).toEqual({ mailSent: true });
  expect(box.mailer.sent.length).toBe(sent + 1);
  const mail = box.mailer.sent.at(-1);
  expect(mail).toMatchObject({ to: 'late@smartup.example', kind: 'staff-invitation' });
  expect(mail?.text).toContain('/uz/staff/setup?token=');
  expect(await describeStaffInvitation(first.token)).toBeNull();
  expect(await describeStaffInvitation(tokenFrom(mail))).toEqual({ email: 'late@smartup.example', name: 'Новый' });
  const list = await listStaffInvitations(ctx);
  expect(list).toMatchObject([{ email: 'late@smartup.example', role: 'agent_l1' }]);
  expect(list[0]?.invitationId).not.toBe(first.invitationId);
  expect(list[0]!.expiresOn.getTime() - Date.now()).toBeGreaterThan(23 * 3600e3);
  expect((await pools.root.query(`select 1 from hdc_audit_log where action = 'staff.invited'`)).rowCount).toBe(2);
});

test('повтор приглашения сброса доступа идёт путём сброса: письмо о сбросе сотруднику', async () => {
  const f = await seedTwoOrgs();
  const ctx = staffCtx(f.adminStaff);
  const target = await enrolledStaffFixture(await getAuth(), { role: 'care' });
  await resetStaffByMail(ctx, { userId: target.userId, locale: 'ru' });
  const row = (await listStaffInvitations(ctx)).find((i) => i.email === target.email);
  expect(row).toBeDefined();
  expect(await resendStaffInvitation(ctx, { invitationId: row!.invitationId, locale: 'en' })).toEqual({ mailSent: true });
  expect(box.mailer.sent.at(-1)).toMatchObject({ to: target.email, kind: 'staff-reset' });
  expect((await pools.root.query(`select 1 from hdc_audit_log where action = 'staff.reset'`)).rowCount).toBe(2);
});

test('не администратор, старый вход, чужое и принятое приглашение: отказ', async () => {
  const f = await seedTwoOrgs();
  const ctx = staffCtx(f.adminStaff);
  const { invitationId } = await invite(ctx, 'guard@smartup.example');
  for (const other of [f.care, f.l1]) {
    await expect(revokeStaffInvitation(staffCtx(other), { invitationId })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(resendStaffInvitation(staffCtx(other), { invitationId, locale: 'ru' })).rejects.toMatchObject({ code: 'forbidden' });
  }
  const stale = new Date(+ctx.freshAuthAt! + 901e3);
  await expect(revokeStaffInvitation(ctx, { invitationId }, stale)).rejects.toMatchObject({ code: 'stale_session' });
  await expect(resendStaffInvitation(ctx, { invitationId, locale: 'ru' }, stale)).rejects.toMatchObject({ code: 'stale_session' });
  await expect(revokeStaffInvitation(ctx, { invitationId: 'not-a-uuid' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(revokeStaffInvitation(ctx, { invitationId: '00000000-0000-7000-8000-000000000000' })).rejects.toMatchObject({ code: 'not_found' });
  // Приглашение в организацию клиента этим путём не отзывается и не повторяется.
  const client = (
    await pools.root.query(
      `insert into hdu_invitations (org_id, email, role, token_hash, expires_on) values ($1, 'client@a.example', 'client_user', encode(sha256(gen_random_uuid()::text::bytea), 'hex'), now() + interval '1 day') returning invitation_id`,
      [f.orgA.orgId],
    )
  ).rows[0].invitation_id as string;
  await expect(revokeStaffInvitation(ctx, { invitationId: client })).rejects.toMatchObject({ code: 'not_found' });
  await expect(resendStaffInvitation(ctx, { invitationId: client, locale: 'ru' })).rejects.toMatchObject({ code: 'not_found' });
  // Принятое тоже not_found.
  await pools.root.query(`update hdu_invitations set accepted_on = now() where invitation_id = $1`, [invitationId]);
  await expect(revokeStaffInvitation(ctx, { invitationId })).rejects.toMatchObject({ code: 'not_found' });
  await expect(resendStaffInvitation(ctx, { invitationId, locale: 'ru' })).rejects.toMatchObject({ code: 'not_found' });
});
