import { expect, test, vi } from 'vitest';

// getDates(): язык и момент из запроса next-intl (решение 0194). Без запроса рабочего места (здесь заголовков запроса нет
// вовсе) пояс TIME_ZONE, без чтения сессии и календаря; пояс календаря рабочего места проверяет client-dates.test.ts.
const now = new Date('2026-11-09T19:10:00Z'); // 10.11.2026, 00:10 по Ташкенту
vi.mock('next-intl/server', () => ({
  getLocale: vi.fn(async () => 'uz'),
  getNow: vi.fn(async () => now),
}));

const { getDates } = await import('@/i18n/dates');

test('getDates takes the locale and the moment from the request, the zone from TIME_ZONE outside the staff workplace', async () => {
  const d = await getDates();
  expect(d.locale).toBe('uz');
  expect(d.now).toBe(now);
  expect(d.timeZone).toBe('Asia/Tashkent');
  const at = new Date('2026-11-10T11:30:00Z');
  expect(d.date(at)).toBe('10.11.2026');
  expect(d.dateTime(at)).toBe('10.11.2026, 16:30');
  expect(d.time(at)).toBe('16:30');
  expect(d.calendar(at)).toBe('bugun, 16:30');
  expect(d.relative(new Date(now.getTime() - 5 * 60_000))).toBe('5 daqiqa oldin');
  expect(d.range(at, new Date('2026-11-17T11:30:00Z'))).toBe('10.11.2026 - 17.11.2026');
  expect(d.month(at)).toBe('noyabr 2026');
  expect(d.weekday(at)).toBe('seshanba');
  // Срок обращения: пояс календаря поддержки передаётся явно (FR-SLA-08).
  expect(d.calendar(at, 'UTC')).toBe('ertaga, 11:30');
});

test('getDates falls back to the default locale for an unknown request locale', async () => {
  const server = await import('next-intl/server');
  vi.mocked(server.getLocale).mockResolvedValueOnce('de');
  expect((await getDates()).locale).toBe('ru');
});
