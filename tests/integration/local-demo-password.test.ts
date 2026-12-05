import fs from 'node:fs';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { getAuth } from '@/modules/hdu/auth/instance';
import { readSession } from '@/modules/hdu/api/request';
import { resolveStaff } from '@/modules/hdu/api/session';
import { signInStaff } from '@/modules/hdu/api/staff';
import { LOCAL_PASSWORD_DEADLINE } from '@/modules/hdu/core/local-demo-password';
import { createStaffFixture, enrolledStaffFixture, newJar } from './helpers/auth';
import { pools } from './helpers/db';

const duration = 96 * 60 * 60 * 1000;
const roles = [['admin', 'admin'], ['operator', 'agent_l1'], ['support-l2', 'agent_l2'], ['care', 'care'], ['product', 'product']] as const;
const emailOf = (local: string) => local + '@demo-1204.smartuphub.test';
function windowFrom(start: Date) {
  vi.stubEnv('HUB_URL', 'http://localhost:3210');
  vi.stubEnv('HUB_DOMAIN', 'localhost');
  vi.stubEnv('SMARTUPHUB_LOCAL_PASSWORD_FROM', start.toISOString());
}
const exists = fs.existsSync;
// Часы стоят за двое суток до жёсткого срока, поэтому тест не зависит от дня запуска.
const setNow = (ms: number) => vi.setSystemTime(new Date(ms));
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: LOCAL_PASSWORD_DEADLINE - 48 * 60 * 60 * 1000 });
  vi.spyOn(fs, 'existsSync').mockImplementation((path) => path === '/.dockerenv' || exists(path));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

test.each(roles)('пароль открывает только выданную сессию %s и срок одинаков для открытых сессий', async (local, role) => {
  const fixture = role === 'admin' ? await enrolledStaffFixture(await getAuth(), { role }) : await createStaffFixture({ role });
  const email = emailOf(local);
  vi.stubEnv('SMARTUPHUB_LOCAL_PASSWORD_USERS', JSON.stringify({ [email]: fixture.userId }));
  await pools.root.query('update auth."user" set email = $1 where id = $2', [email, fixture.userId]);
  const start = new Date(Date.now() - duration + 15 * 60 * 1000);
  windowFrom(start);
  const login = { email, password: fixture.password };
  const jar = newJar();
  expect((await signInStaff({ email, password: 'incorrect-test-password' }, newJar().request)).step).toBe('error');
  expect((await signInStaff(login, jar.request)).step).toBe('signed_in');
  const session = await readSession(jar.request);
  expect(session?.session.secondFactorAt).toBeNull();
  expect(session?.user.twoFactorEnabled).toBe(role === 'admin');
  const end = start.getTime() + duration;
  expect(await resolveStaff(session, new Date(end - 1))).toMatchObject({ actor: { userId: fixture.userId, staffRole: role }, passwordAccessUntil: end });
  expect(await resolveStaff(session, new Date(end))).toEqual({ denied: 'no_second_factor' });
  vi.stubEnv('SMARTUPHUB_LOCAL_PASSWORD_USERS', JSON.stringify({ [email]: '00000000-0000-0000-0000-000000000001' }));
  expect(await resolveStaff(session, new Date())).toEqual({ denied: 'no_second_factor' });
  vi.stubEnv('SMARTUPHUB_LOCAL_PASSWORD_USERS', JSON.stringify({ [email]: fixture.userId }));
  vi.stubEnv('HUB_URL', 'https://hub.example');
  expect(await resolveStaff(session, new Date())).toEqual({ denied: 'no_second_factor' });
  windowFrom(new Date(Date.now() - duration - 1000));
  const next = await signInStaff(login, newJar().request);
  expect(next.step).toBe(role === 'admin' ? 'code' : 'enroll');
});

test('окно закрыто для постороннего адреса, другой роли и сессии до начала окна', async () => {
  const staff = await createStaffFixture({ role: 'care' });
  vi.stubEnv('SMARTUPHUB_LOCAL_PASSWORD_USERS', JSON.stringify({ [emailOf('admin')]: staff.userId, [emailOf('care')]: staff.userId }));
  windowFrom(new Date(Date.now() - 10000));
  expect((await signInStaff(staff, newJar().request)).step).toBe('enroll');
  await pools.root.query('update auth."user" set email = $1 where id = $2', [emailOf('admin'), staff.userId]);
  expect((await signInStaff({ ...staff, email: emailOf('admin') }, newJar().request)).step).toBe('enroll');
  await pools.root.query('update auth."user" set email = $1 where id = $2', [emailOf('care'), staff.userId]);
  vi.stubEnv('SMARTUPHUB_LOCAL_PASSWORD_FROM', '');
  const jar = newJar();
  expect((await signInStaff({ ...staff, email: emailOf('care') }, jar.request)).step).toBe('enroll');
  windowFrom(new Date(Date.now() - 10000));
  expect(await resolveStaff(await readSession(jar.request), new Date())).toEqual({ denied: 'no_second_factor' });
});

test('жёсткий срок: окно не выходит за LOCAL_PASSWORD_DEADLINE и не открывается после него при любой дате начала', async () => {
  const staff = await createStaffFixture({ role: 'care' });
  const email = emailOf('care');
  vi.stubEnv('SMARTUPHUB_LOCAL_PASSWORD_USERS', JSON.stringify({ [email]: staff.userId }));
  await pools.root.query('update auth."user" set email = $1 where id = $2', [email, staff.userId]);
  const login = { email, password: staff.password };

  windowFrom(new Date(LOCAL_PASSWORD_DEADLINE - 60 * 60 * 1000));
  setNow(LOCAL_PASSWORD_DEADLINE - 30 * 60 * 1000);
  const jar = newJar();
  expect((await signInStaff(login, jar.request)).step).toBe('signed_in');
  const session = await readSession(jar.request);
  expect(await resolveStaff(session, new Date(LOCAL_PASSWORD_DEADLINE - 1))).toMatchObject({ passwordAccessUntil: LOCAL_PASSWORD_DEADLINE });
  expect(await resolveStaff(session, new Date(LOCAL_PASSWORD_DEADLINE))).toEqual({ denied: 'no_second_factor' });

  windowFrom(new Date(LOCAL_PASSWORD_DEADLINE + 60 * 60 * 1000));
  setNow(LOCAL_PASSWORD_DEADLINE + 2 * 60 * 60 * 1000);
  expect((await signInStaff(login, newJar().request)).step).toBe('enroll');
});
