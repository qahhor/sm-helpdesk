import { beforeEach, expect, test, vi } from 'vitest';

// getClientDates(): даты кабинета клиента по поясу устройства из куки hub_tz (веха CA, поток В; FR-I18N-08, решения
// 0310 ответ 2, 0313). getDates() рабочего места куку не читает: даты сотрудника в поясе календаря поддержки, как
// сроки (аудит 06.12.2026, С8; план UX7, ответ владельца А). Срок обращения в кабинете по-прежнему в поясе календаря
// поддержки: его передают вторым аргументом (FR-SLA-08).

const now = new Date('2026-11-09T19:10:00Z'); // 10.11.2026, 00:10 по Ташкенту, 09.11.2026, 20:10 по Берлину
vi.mock('next-intl/server', () => ({ getLocale: vi.fn(async () => 'ru'), getNow: vi.fn(async () => now) }));
const jar = new Map<string, string>();
const request = { path: '/ru/agent/queues' };
vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({ get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined) })),
  headers: vi.fn(async () => new Headers({ 'x-hub-path': request.path })),
}));
const env = { HUB_URL: 'http://localhost:3000' };
vi.mock('@/env', () => ({ getEnv: () => env }));
const calendar = { timeZone: 'Asia/Tashkent' };
const staffActor = { type: 'staff' };
const requireStaffActor = vi.fn(async () => ({ actor: staffActor }));
const loadSlaConfigForRequest = vi.fn(async (actor: unknown) => (actor === staffActor ? { calendar } : null));
vi.mock('@/modules/hdu/api', () => ({ requireStaffActor }));
vi.mock('@/modules/hdr/api', () => ({ loadSlaConfigForRequest }));

const { getClientDates, getDates, isStaffPath, storedClientTimeZone } = await import('@/i18n/dates');
const at = new Date('2026-11-10T11:30:00Z'); // 16:30 по Ташкенту, 12:30 по Берлину

beforeEach(() => {
  jar.clear();
  calendar.timeZone = 'Asia/Tashkent';
  request.path = '/ru/agent/queues';
  requireStaffActor.mockClear();
  loadSlaConfigForRequest.mockClear();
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

test('the staff workplace keeps the calendar zone (Tashkent by default) whatever the cookie says', async () => {
  jar.set('hub_tz', 'Europe/Berlin');
  const d = await getDates();
  expect(d.timeZone).toBe('Asia/Tashkent');
  expect(d.dateTime(at)).toBe('10.11.2026, 16:30');
});

test('the staff workplace follows the zone of the support calendar (audit 06.12.2026, C8)', async () => {
  calendar.timeZone = 'Europe/Moscow';
  const d = await getDates();
  expect(d.timeZone).toBe('Europe/Moscow');
  expect(d.dateTime(at)).toBe('10.11.2026, 14:30');
  // Испорченное имя пояса в календаре: запасной Ташкент, а не ошибка страницы.
  calendar.timeZone = 'Mars/Olympus_Mons';
  expect((await getDates()).timeZone).toBe('Asia/Tashkent');
});

test('outside the staff workplace getDates keeps TIME_ZONE and reads neither the session nor the calendar', async () => {
  calendar.timeZone = 'Europe/Moscow';
  for (const path of ['/ru/tickets/SUP-1', '/uz/kb/a/1', '/en/agents', '']) {
    request.path = path;
    expect((await getDates()).timeZone).toBe('Asia/Tashkent');
  }
  expect(requireStaffActor).not.toHaveBeenCalled();
  expect(loadSlaConfigForRequest).not.toHaveBeenCalled();
  for (const path of ['/ru/agent', '/uz/agent/tickets/SUP-1', '/en/agent?queue=all']) expect(isStaffPath(path)).toBe(true);
  for (const path of ['/ru/agentx', '/agent', '/de/agent', '/ru/portal/agent']) expect(isStaffPath(path)).toBe(false);
});
