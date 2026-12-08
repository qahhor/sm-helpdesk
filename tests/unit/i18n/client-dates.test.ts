import { beforeEach, expect, test, vi } from 'vitest';

// getClientDates(): даты кабинета клиента по поясу устройства из куки hub_tz (веха CA, поток В; FR-I18N-08, решения
// 0310 ответ 2, 0313). getDates() рабочего места куку не читает. Срок обращения по-прежнему в поясе календаря
// поддержки: его передают вторым аргументом (FR-SLA-08).

const now = new Date('2026-11-09T19:10:00Z'); // 10.11.2026, 00:10 по Ташкенту, 09.11.2026, 20:10 по Берлину
vi.mock('next-intl/server', () => ({ getLocale: vi.fn(async () => 'ru'), getNow: vi.fn(async () => now) }));
const jar = new Map<string, string>();
vi.mock('next/headers', () => ({ cookies: vi.fn(async () => ({ get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined) })) }));
const env = { HUB_URL: 'http://localhost:3000' };
vi.mock('@/env', () => ({ getEnv: () => env }));

const { getClientDates, getDates, storedClientTimeZone } = await import('@/i18n/dates');
const at = new Date('2026-11-10T11:30:00Z'); // 16:30 по Ташкенту, 12:30 по Берлину

beforeEach(() => {
  jar.clear();
  env.HUB_URL = 'http://localhost:3000';
});

test('the cabinet shows dates in the zone of the device from the cookie', async () => {
  jar.set('hub_tz', 'Europe/Berlin');
  const d = await getClientDates();
  expect(d.timeZone).toBe('Europe/Berlin');
  expect(d.dateTime(at)).toBe('10.11.2026, 12:30');
  expect(d.calendar(at)).toBe('завтра, 12:30');
  // Срок обращения: пояс календаря поддержки, кука на него не влияет (FR-SLA-08).
  expect(d.calendar(at, 'Asia/Tashkent')).toBe('сегодня, 16:30');
  expect(d.dateTime(at, 'Asia/Tashkent')).toBe('10.11.2026, 16:30');
  expect(await storedClientTimeZone()).toBe('Europe/Berlin');
});

test('no cookie, a substituted or an unknown zone: Tashkent (CA-S4)', async () => {
  expect((await getClientDates()).timeZone).toBe('Asia/Tashkent');
  expect(await storedClientTimeZone()).toBeNull();
  for (const value of ['', 'Mars/Olympus_Mons', '"><script>', `Europe/${'A'.repeat(80)}`]) {
    jar.set('hub_tz', value);
    expect((await getClientDates()).timeZone).toBe('Asia/Tashkent');
    expect(await storedClientTimeZone()).toBeNull();
  }
});

test('on https only the __Host- cookie counts: a plain one could come from a neighbour subdomain', async () => {
  env.HUB_URL = 'https://hub.example';
  jar.set('hub_tz', 'Europe/Berlin');
  expect((await getClientDates()).timeZone).toBe('Asia/Tashkent');
  jar.set('__Host-hub_tz', 'Asia/Tokyo');
  expect((await getClientDates()).timeZone).toBe('Asia/Tokyo');
});

test('the staff workplace and e-mails keep Tashkent whatever the cookie says', async () => {
  jar.set('hub_tz', 'Europe/Berlin');
  const d = await getDates();
  expect(d.timeZone).toBe('Asia/Tashkent');
  expect(d.dateTime(at)).toBe('10.11.2026, 16:30');
});
