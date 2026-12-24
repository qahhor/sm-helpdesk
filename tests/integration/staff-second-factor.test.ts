import { expect, test } from 'vitest';
import type { SystemActor } from '@/db/with-actor';
import { getAuth } from '@/modules/hdu/auth/instance';
import { completeLoginLink, requestLoginLink } from '@/modules/hdu/api/login-link';
import { readSession } from '@/modules/hdu/api/request';
import { getStaffSecondFactor, setStaffSecondFactor, staffSecondFactorPolicy } from '@/modules/hdu/api/second-factor';
import { resolveStaff, type StaffContext } from '@/modules/hdu/api/session';
import { acceptStaffInvitation, signInStaff, verifyStaffCode } from '@/modules/hdu/api/staff';
import { inviteStaff } from '@/modules/hdu/api/staff-admin';
import { STAFF_IDLE_SEC, STAFF_SESSION_TTL_SEC } from '@/modules/hdu/pref';
import { freshTotp } from '../helpers/totp';
import {
  clientSession,
  createStaffFixture,
  enrolledStaffFixture,
  newJar,
  noRequest,
  onLiveAddress,
  setStaffSecondFactorForTest,
  staffCtx,
  staffWithRole,
  verifiedClientFixture,
} from './helpers/auth';
import { pools } from './helpers/db';
import { memoryMailerPerTest, tokenFrom } from './helpers/mail';

// Переключаемый второй фактор сотрудников, длинная сессия и вход сотрудника по ссылке (план ID1, решение 0512).

const box = memoryMailerPerTest();
const system: SystemActor = { type: 'system', job: 'test' };
const HOUR = 3600 * 1000;

/** Сотрудник через приглашение и принятие: пароль задан, второй фактор не подключён. */
async function acceptedStaff(role: 'care' | 'admin' | 'agent_l1' = 'care') {
  const email = `sf-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@smartup.example`;
  const password = 'correct-horse-12';
  const { token } = await inviteStaff(system, { email, name: 'Камила', role });
  await acceptStaffInvitation({ token, name: 'Камила', password });
  const userId = (await pools.root.query(`select id from auth."user" where email = $1`, [email])).rows[0].id as string;
  return { userId, email, password };
}

const sessionsOf = async (userId: string) =>
  (await pools.root.query(`select id, "secondFactorAt", "freshAuthAt", "createdAt", "expiresAt" from auth.session where "userId" = $1`, [userId])).rows;

const signedIn = async (userId: string) =>
  (await pools.root.query(`select diff from hdc_audit_log where action = 'staff.signed_in' and object_id = $1`, [userId])).rows.map((row) => row.diff);

// --- Вход паролем ---

test('по умолчанию второй фактор выключен: сотрудник без TOTP входит паролем сразу, без подключения', async () => {
  expect(await getStaffSecondFactor()).toBe(false);
  const staff = await acceptedStaff('care');
  const jar = newJar({ 'x-forwarded-for': '203.0.113.31' });
  expect(await signInStaff({ email: staff.email, password: staff.password }, jar.request)).toEqual({ step: 'done' });
  const ctx = (await resolveStaff(await readSession(jar.request), new Date())) as StaffContext;
  expect(ctx.actor).toEqual({ type: 'staff', userId: staff.userId, staffRole: 'care' });
  expect(ctx.freshAuthAt).toBeInstanceOf(Date);
  const [session] = await sessionsOf(staff.userId);
  expect(session.secondFactorAt).toBeNull();
  expect((await pools.root.query(`select "twoFactorEnabled" from auth."user" where id = $1`, [staff.userId])).rows[0].twoFactorEnabled ?? false).toBe(false);
  expect(await signedIn(staff.userId)).toEqual([{ via: 'password' }]);
});

test('выключен: сотрудник с подключённым TOTP входит без кода, привязка остаётся, шага кода нет', async () => {
  const staff = await enrolledStaffFixture(await getAuth(), { role: 'agent_l2' });
  const jar = newJar();
  expect(await signInStaff({ email: staff.email, password: staff.password }, jar.request)).toEqual({ step: 'done' });
  expect(await resolveStaff(await readSession(jar.request), new Date())).toHaveProperty('actor');
  expect(await sessionsOf(staff.userId)).toHaveLength(1);
  // Привязка не тронута, запись шага кода библиотеки убрана.
  expect((await pools.root.query(`select 1 from auth."twoFactor" where "userId" = $1`, [staff.userId])).rowCount).toBe(1);
  expect((await pools.root.query(`select "twoFactorEnabled" from auth."user" where id = $1`, [staff.userId])).rows[0].twoFactorEnabled).toBe(true);
  expect((await pools.root.query(`select 1 from auth.verification where value = $1`, [staff.userId])).rowCount).toBe(0);
  expect(jar.cookie()).not.toMatch(/two_factor=/);
  expect(await verifyStaffCode({ code: freshTotp(staff.totpSecret) }, jar.request)).toEqual({ ok: false, code: 'sign_in_expired' });
  expect(await signedIn(staff.userId)).toEqual([{ via: 'password' }]);
});

test('выключен: неверный пароль по-прежнему не пускает и пишется в журнал', async () => {
  const staff = await enrolledStaffFixture(await getAuth(), { role: 'care' });
  expect(await signInStaff({ email: staff.email, password: 'wrong-password-1' }, noRequest)).toEqual({ step: 'error', code: 'invalid_credentials' });
  expect(await sessionsOf(staff.userId)).toEqual([]);
  const failed = (await pools.root.query(`select diff from hdc_audit_log where action = 'staff.sign_in_failed' and object_id = $1`, [staff.userId])).rows;
  expect(failed).toEqual([{ diff: { step: 'password' } }]);
});

test('включён: код спрашивается, подключение для сотрудника без TOTP, сессия без кода рабочее место не открывает', async () => {
  // Сессия, открытая паролем до включения.
  const early = await enrolledStaffFixture(await getAuth(), { role: 'care' });
  const earlyJar = newJar();
  expect((await signInStaff({ email: early.email, password: early.password }, earlyJar.request)).step).toBe('done');
  await setStaffSecondFactorForTest(true);
  expect(await resolveStaff(await readSession(earlyJar.request), new Date())).toEqual({ denied: 'no_second_factor' });

  const jar = newJar();
  expect(await signInStaff({ email: early.email, password: early.password }, jar.request)).toEqual({ step: 'code' });
  expect(await verifyStaffCode({ code: freshTotp(early.totpSecret) }, jar.request)).toEqual({ ok: true });
  expect(await resolveStaff(await readSession(jar.request), new Date())).toHaveProperty('actor');

  const fresh = await acceptedStaff('agent_l1');
  expect((await signInStaff({ email: fresh.email, password: fresh.password }, newJar().request)).step).toBe('enroll');
});

test('свой закрытый путь входа: сотруднику только способ staff_password и только при выключенной настройке', async () => {
  const auth = await getAuth();
  const staff = await createStaffFixture({ role: 'care' });
  const client = await verifiedClientFixture('sf-client@acme.test');
  // Клиентские способы сотруднику закрыты.
  await expect(auth.api.signInTrusted({ body: { userId: staff.userId, via: 'invitation' }, headers: new Headers() })).rejects.toThrow();
  // Способ сотрудника клиенту закрыт.
  await expect(auth.api.signInTrusted({ body: { userId: client.userId, via: 'staff_password' }, headers: new Headers() })).rejects.toThrow();
  await expect(auth.api.signInTrusted({ body: { userId: staff.userId, via: 'staff_password' }, headers: new Headers() })).resolves.toHaveProperty('token');
  await setStaffSecondFactorForTest(true);
  await expect(auth.api.signInTrusted({ body: { userId: staff.userId, via: 'staff_password' }, headers: new Headers() })).rejects.toThrow();
});

// --- Переключатель ---

test('настройку меняет только администратор со свежим входом, вход проверяется схемой', async () => {
  const care = await staffWithRole('care');
  const admin = await staffWithRole('admin');
  await expect(setStaffSecondFactor(staffCtx(care), { required: true })).rejects.toMatchObject({ code: 'forbidden' });
  const stale = { ...staffCtx(admin), freshAuthAt: new Date(Date.now() - 16 * 60 * 1000) };
  await expect(setStaffSecondFactor(stale, { required: true })).rejects.toMatchObject({ code: 'stale_session' });
  await expect(setStaffSecondFactor({ ...staffCtx(admin), freshAuthAt: null }, { required: true })).rejects.toMatchObject({ code: 'stale_session' });
  await expect(setStaffSecondFactor(staffCtx(admin), { required: 'yes' })).rejects.toMatchObject({ code: 'invalid_input' });
  expect(await getStaffSecondFactor()).toBe(false);
  expect((await pools.root.query(`select 1 from hdc_audit_log where action = 'settings.changed'`)).rowCount).toBe(0);
});

test('включение пишет журнал и завершает сессии сотрудников без кода; сессии клиентов и с кодом остаются', async () => {
  const admin = await staffWithRole('admin');
  const withoutCode = await acceptedStaff('care');
  expect((await signInStaff({ email: withoutCode.email, password: withoutCode.password }, newJar().request)).step).toBe('done');
  const withCode = await enrolledStaffFixture(await getAuth(), { role: 'agent_l1' });
  await setStaffSecondFactorForTest(true);
  const codeJar = newJar();
  expect((await signInStaff({ email: withCode.email, password: withCode.password }, codeJar.request)).step).toBe('code');
  expect(await verifyStaffCode({ code: freshTotp(withCode.totpSecret) }, codeJar.request)).toEqual({ ok: true });
  await setStaffSecondFactorForTest(false);
  const client = await verifiedClientFixture('sf-keep@acme.test');
  await clientSession({ userId: client.userId });

  expect(await setStaffSecondFactor(staffCtx(admin), { required: true })).toEqual({ required: true, revoked: 1 });
  expect(await getStaffSecondFactor()).toBe(true);
  expect(await sessionsOf(withoutCode.userId)).toEqual([]);
  expect(await sessionsOf(withCode.userId)).toHaveLength(1);
  expect(await sessionsOf(client.userId)).toHaveLength(1);
  const audit = (await pools.root.query(`select action, actor_id, object_id, diff from hdc_audit_log where object_type = 'setting' order by audit_id`)).rows;
  expect(audit).toEqual([
    { action: 'settings.changed', actor_id: admin.userId, object_id: 'staff.second_factor', diff: expect.objectContaining({ code: 'staff.second_factor', to: true }) },
    { action: 'session.revoked', actor_id: admin.userId, object_id: 'staff.second_factor', diff: { withoutSecondFactor: 1 } },
  ]);

  // Выключение сессии не трогает.
  expect(await setStaffSecondFactor(staffCtx(admin), { required: false })).toEqual({ required: false, revoked: 0 });
  expect(await getStaffSecondFactor()).toBe(false);
  expect(await sessionsOf(withCode.userId)).toHaveLength(1);
});

// --- Вход по ссылке ---

test('выключен: действующий сотрудник с паролем получает ссылку и входит по ней в рабочее место', async () => {
  const staff = await acceptedStaff('agent_l1');
  expect(await requestLoginLink({ email: staff.email, locale: 'ru', next: '/ru/agent' }, noRequest)).toEqual({ ok: true });
  expect(box.mailer.sent).toHaveLength(1);
  const jar = newJar({ 'x-forwarded-for': '203.0.113.32' });
  expect(await completeLoginLink({ token: tokenFrom(box.mailer.sent[0]), locale: 'ru', next: '/ru/agent' }, jar.request)).toEqual({ ok: true, next: '/ru/agent' });
  const ctx = (await resolveStaff(await readSession(jar.request), new Date())) as StaffContext;
  expect(ctx.actor).toEqual({ type: 'staff', userId: staff.userId, staffRole: 'agent_l1' });
  // Ссылка на почту не даёт свежего входа (план AU1, И1; решение 0566): действия со свежим входом просят пароль.
  expect(ctx.freshAuthAt).toBeNull();
  expect(await signedIn(staff.userId)).toEqual([{ via: 'email_link' }]);
  // Сотрудник не попадает в журнал входа клиентов.
  expect((await pools.root.query(`select 1 from hdc_audit_log where action = 'user.signed_in' and object_id = $1`, [staff.userId])).rowCount).toBe(0);
});

test('ссылка не уходит при включённой настройке, роботу, заблокированному и сброшенному сотруднику', async () => {
  const bot = await createStaffFixture({ role: 'agent_bot' });
  const blocked = await createStaffFixture({ role: 'care', state: 'passive' });
  const reset = await createStaffFixture({ role: 'care' });
  await pools.root.query(`delete from auth.account where "userId" = $1 and "providerId" = 'credential'`, [reset.userId]);
  for (const email of [bot.email, blocked.email, reset.email]) expect(await requestLoginLink({ email, locale: 'ru' }, noRequest)).toEqual({ ok: true });
  expect(box.mailer.sent).toEqual([]);
  const active = await createStaffFixture({ role: 'care' });
  await setStaffSecondFactorForTest(true);
  expect(await requestLoginLink({ email: active.email, locale: 'ru' }, noRequest)).toEqual({ ok: true });
  expect(box.mailer.sent).toEqual([]);
});

test('ссылка, выданная при выключенной настройке, не входит после включения', async () => {
  const staff = await acceptedStaff('care');
  await requestLoginLink({ email: staff.email, locale: 'ru' }, noRequest);
  const token = tokenFrom(box.mailer.sent[0]);
  await setStaffSecondFactorForTest(true);
  expect(await completeLoginLink({ token, locale: 'ru' }, noRequest)).toEqual({ ok: false, code: 'link_invalid' });
  expect(await sessionsOf(staff.userId)).toEqual([]);
});

test('администратор, вошедший по ссылке, меняет настройку со свежим входом только после пароля', async () => {
  // Аудит 16.12.2026, S2: кто получил доступ к почте администратора, не получает по ссылке действия со свежим входом.
  const admin = await acceptedStaff('admin');
  await requestLoginLink({ email: admin.email, locale: 'ru', next: '/ru/agent' }, noRequest);
  const jar = newJar({ 'x-forwarded-for': '203.0.113.33' });
  await completeLoginLink({ token: tokenFrom(box.mailer.sent[0]), locale: 'ru', next: '/ru/agent' }, jar.request);
  const byLink = (await resolveStaff(await readSession(jar.request), new Date())) as StaffContext;
  await expect(setStaffSecondFactor(byLink, { required: true })).rejects.toMatchObject({ code: 'stale_session' });
  expect(await getStaffSecondFactor()).toBe(false);
  const passwordJar = newJar({ 'x-forwarded-for': '203.0.113.33' });
  expect(await signInStaff({ email: admin.email, password: admin.password }, passwordJar.request)).toEqual({ step: 'done' });
  const byPassword = (await resolveStaff(await readSession(passwordJar.request), new Date())) as StaffContext;
  await setStaffSecondFactor(byPassword, { required: true });
  expect(await getStaffSecondFactor()).toBe(true);
});

// --- Рабочий адрес (план HDC2, 0.1) ---

test('рабочий адрес: код обязателен и без настройки, вход без кода и ссылка на почту закрыты', async () => {
  const staff = await enrolledStaffFixture(await getAuth(), { role: 'care' });
  // Сессия паролем без кода, открытая до переезда на рабочий адрес.
  const early = newJar();
  expect(await signInStaff({ email: staff.email, password: staff.password }, early.request)).toEqual({ step: 'done' });
  expect(await staffSecondFactorPolicy()).toEqual({ required: false, enforced: false });

  await onLiveAddress(async () => {
    expect(await staffSecondFactorPolicy()).toEqual({ required: true, enforced: true });
    expect(await getStaffSecondFactor()).toBe(true);
    expect(await resolveStaff(await readSession(early.request), new Date())).toEqual({ denied: 'no_second_factor' });
    expect(await signInStaff({ email: staff.email, password: staff.password }, newJar().request)).toEqual({ step: 'code' });
    expect(await requestLoginLink({ email: staff.email, locale: 'ru' }, noRequest)).toEqual({ ok: true });
    expect(box.mailer.sent).toEqual([]);
  });
});

test('рабочий адрес: выключить второй фактор нельзя, настройка и журнал не меняются', async () => {
  const admin = await staffWithRole('admin');
  await setStaffSecondFactorForTest(true);
  await onLiveAddress(async () => {
    await expect(setStaffSecondFactor(staffCtx(admin), { required: false })).rejects.toMatchObject({ code: 'second_factor_enforced' });
  });
  expect((await pools.root.query(`select value from hdc_settings where code = 'staff.second_factor'`)).rows).toEqual([{ value: true }]);
  expect((await pools.root.query(`select 1 from hdc_audit_log where action = 'settings.changed'`)).rowCount).toBe(0);
});

// --- Сроки ---

test('сессия сотрудника живёт 7 дней от входа и закрывается после 24 часов простоя', async () => {
  expect(STAFF_SESSION_TTL_SEC).toBe(7 * 24 * 3600);
  expect(STAFF_IDLE_SEC).toBe(24 * 3600);
  const staff = await acceptedStaff('care');
  const jar = newJar();
  expect((await signInStaff({ email: staff.email, password: staff.password }, jar.request)).step).toBe('done');
  const [row] = await sessionsOf(staff.userId);
  expect(new Date(row.expiresAt).getTime() - new Date(row.createdAt).getTime()).toBeGreaterThan(7 * 24 * HOUR - 60_000);
  const session = await readSession(jar.request);
  expect(await resolveStaff(session, new Date(Date.now() + 24 * HOUR - 60_000))).toHaveProperty('actor');
  expect(await resolveStaff(session, new Date(Date.now() + 24 * HOUR + 60_000))).toEqual({ denied: 'idle' });

  const busy = await acceptedStaff('agent_l1');
  const busyJar = newJar();
  await signInStaff({ email: busy.email, password: busy.password }, busyJar.request);
  await pools.root.query(`update auth.session set "staffActiveAt" = now() + interval '6 days 23 hours' where "userId" = $1`, [busy.userId]);
  const busySession = await readSession(busyJar.request);
  expect(await resolveStaff(busySession, new Date(Date.now() + 7 * 24 * HOUR - 60_000))).toHaveProperty('actor');
  expect(await resolveStaff(busySession, new Date(Date.now() + 7 * 24 * HOUR + 1000))).toEqual({ denied: 'expired' });
});
