import { expect, test, vi } from 'vitest';
import { clientTimeZone, deviceTimeZone, timeZoneCookieLine, timeZoneCookieName } from '@/i18n/time-zone';

// Пояс клиента из куки hub_tz (веха CA, поток В; FR-I18N-08, решения 0160 п. 4, 0310 ответ 2, 0313). Кука приходит из
// браузера и может быть подставлена (CA-S4): значение вне базы поясов Intl, пустое, длинное или с посторонними
// знаками игнорируется, действует Asia/Tashkent; в разметку уходит имя пояса из Intl, а не строка куки.

test('a valid zone from the cookie is applied in the spelling of Intl', () => {
  expect(clientTimeZone('Europe/Berlin')).toBe('Europe/Berlin');
  expect(clientTimeZone('Asia/Samarkand')).toBe('Asia/Samarkand');
  expect(clientTimeZone('Etc/GMT-5')).toBe('Etc/GMT-5');
  expect(clientTimeZone('UTC')).toBe('UTC');
  // Регистр букв берётся у Intl: строка куки в разметку не попадает.
  expect(clientTimeZone('europe/berlin')).toBe('Europe/Berlin');
});

test.each([
  ['no cookie', undefined],
  ['empty', ''],
  ['unknown zone', 'Mars/Olympus_Mons'],
  ['markup', 'Europe/Berlin"><script>alert(1)</script>'],
  ['path', '../../etc/passwd'],
  ['offset', '+05:00'],
  ['spaces', 'Europe/ Berlin'],
  ['too long', `Europe/${'A'.repeat(80)}`],
  ['not a string', 42],
])('%s gives Tashkent (CA-S4)', (_name, raw) => {
  expect(clientTimeZone(raw)).toBe('Asia/Tashkent');
});

test('cookie name: __Host- on https, plain on http, as the locale cookie', () => {
  expect(timeZoneCookieName(true)).toBe('__Host-hub_tz');
  expect(timeZoneCookieName(false)).toBe('hub_tz');
});

test('cookie line: a year, the whole site, Lax, Secure only on https', () => {
  expect(timeZoneCookieLine('Europe/Berlin', true)).toBe('__Host-hub_tz=Europe/Berlin; path=/; max-age=31536000; samesite=lax; secure');
  expect(timeZoneCookieLine('Europe/Berlin', false)).toBe('hub_tz=Europe/Berlin; path=/; max-age=31536000; samesite=lax');
});

test('device time zone follows the current system setting and rejects invalid names', () => {
  try {
    let zone = 'Europe/Berlin';
    vi.stubGlobal('Temporal', { Now: { timeZoneId: () => zone } });
    expect(deviceTimeZone()).toBe('Europe/Berlin');
    zone = 'Asia/Tashkent';
    expect(deviceTimeZone()).toBe('Asia/Tashkent');
    zone = 'UTC';
    expect(deviceTimeZone()).toBe('UTC');
    zone = 'Etc/GMT-5';
    expect(deviceTimeZone()).toBe('Etc/GMT-5');
    zone = 'No/Such';
    expect(deviceTimeZone()).toBeNull();
    zone = '+05:00';
    expect(deviceTimeZone()).toBeNull();
    vi.stubGlobal('Temporal', undefined);
    expect(deviceTimeZone()).toBe(new Intl.DateTimeFormat().resolvedOptions().timeZone);
  } finally {
    vi.unstubAllGlobals();
  }
});
