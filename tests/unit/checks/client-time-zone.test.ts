import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, test } from 'vitest';

// Где действует пояс клиента (веха CA, поток В; решение 0310, ответ 2; решение 0313): только кабинет клиента и виджет.
// Страницы кабинета берут даты через getClientDates (пояс из куки hub_tz), рабочее место, открытая справка, письма и
// остальные зоны через getDates (Ташкент). Проверка по тексту файлов: новый файл кабинета с getDates или файл другой
// зоны с getClientDates и куки пояса падает здесь, а не у клиента в другом поясе.

const ROOT = process.cwd();
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
const rel = (path: string) => relative(ROOT, path).replaceAll('\\', '/');
const all = files(join(ROOT, 'src')).map((path) => ({ path: rel(path), text: readFileSync(path, 'utf8') }));
const PORTAL = 'src/app/[locale]/(portal)/';

test('every cabinet page takes dates in the client zone', () => {
  const offenders = all.filter((f) => f.path.startsWith(PORTAL) && /\bgetDates\b/.test(f.text)).map((f) => f.path);
  expect(offenders).toEqual([]);
  // Проверка не пустая: кабинет действительно пишет даты.
  expect(all.filter((f) => f.path.startsWith(PORTAL) && /\bgetClientDates\b/.test(f.text)).length).toBeGreaterThan(10);
});

test('the client zone and its cookie stay out of the staff workplace, the public help and e-mails', () => {
  const allowed = (path: string) => path.startsWith(PORTAL) || path === 'src/i18n/dates.ts' || path === 'src/i18n/time-zone.ts' || path === 'src/i18n/locales.ts' || path === 'src/ui/shell/TimeZoneCookie.tsx';
  const offenders = all.filter((f) => !allowed(f.path) && /\b(getClientDates|storedClientTimeZone|TIME_ZONE_COOKIE|timeZoneCookieName|hub_tz)\b/.test(f.text)).map((f) => f.path);
  expect(offenders).toEqual([]);
});

test('the cabinet shell writes the cookie; the widget takes the zone of the device without a cookie', () => {
  const portalLayout = all.find((f) => f.path === `${PORTAL}layout.tsx`)!.text;
  // Сохранённый пояс читается вместе с остальной оболочкой (UX6, П9, решение 0319) и уходит в TimeZoneCookie.
  expect(portalLayout).toMatch(/storedClientTimeZone\(\)/);
  expect(portalLayout).toMatch(/<TimeZoneCookie stored=\{storedTimeZone\} \/>/);
  // Виджет во фрейме чужого сайта куки не получает (прокси снимает заголовок Cookie): пояс устройства берётся в браузере.
  const tez = all.find((f) => f.path === 'src/ui/widget/TezMessage.tsx')!.text;
  expect(tez).toMatch(/useDeviceTimeZone\(\)/);
});
