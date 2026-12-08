import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { returnDayIn, staffReturn, TASHKENT_DEFAULT, type WorkCalendar } from '@/modules/hdt/sla';
import { CLIENT_NAV, clientMenuLinks, hintsView, isActive } from '@/ui/shell/client/nav-config';

// Кабинет клиента U1-2б (план U1, решения 4 и 10; решения 0297 и 0302): меню "Главная, Обращения, Справка, Идеи",
// профиль в меню под аватаром, подсказки первого входа в одну строку после первого просмотра, текст "чего ждать" вне
// рабочего времени (UX-C-04).

test('основное меню: ровно четыре пункта, "Справка" вместо "Профиля" (решение 0297, пункт 2)', () => {
  expect(CLIENT_NAV.map((item) => `${item.key}:${item.href}`)).toEqual(['home:/', 'tickets:/tickets', 'help:/help', 'ideas:/ideas']);
});

test('"Справка" отмечена на вложенных страницах справки, главная только по точному адресу', () => {
  expect(isActive('/help/a/12-otchet', '/help')).toBe(true);
  expect(isActive('/help', '/help')).toBe(true);
  expect(isActive('/helpdesk', '/help')).toBe(false);
  expect(isActive('/help', '/')).toBe(false);
});

test('меню под аватаром: профиль всем, каналы связи при включённом канале, организация только администратору клиента', () => {
  const keys = (input: Parameters<typeof clientMenuLinks>[0]) => clientMenuLinks(input).map((link) => `${link.key}:${link.href}`);
  expect(keys({ orgAdmin: false, channels: false })).toEqual(['profile:/settings']);
  expect(keys({ orgAdmin: false, channels: true })).toEqual(['profile:/settings', 'channels:/settings#channels']);
  expect(keys({ orgAdmin: true, channels: true })).toEqual(['profile:/settings', 'channels:/settings#channels', 'organization:/org']);
  expect(keys({ orgAdmin: true, channels: false })).toEqual(['profile:/settings', 'organization:/org']);
});

test('справки и чата в меню под аватаром больше нет: они в основном меню и в шапке', () => {
  const hrefs = clientMenuLinks({ orgAdmin: true, channels: true }).map((link) => link.href);
  expect(hrefs).not.toContain('/help');
  expect(hrefs).not.toContain('/chat');
});

test('подсказки первого входа: раскрыты при первом показе, потом одной строкой, после "Понятно" их нет (UX-C-14)', () => {
  expect(hintsView({ pending: true, folded: false })).toBe('open');
  expect(hintsView({ pending: true, folded: true })).toBe('folded');
  expect(hintsView({ pending: false, folded: false })).toBe('hidden');
  expect(hintsView({ pending: false, folded: true })).toBe('hidden');
});

/** Местное время Ташкента 'YYYY-MM-DD HH:mm' как момент времени. 23.11.2026 понедельник. */
const at = (local: string) => new Date(`${local.replace(' ', 'T')}:00+05:00`);

test.each([
  ['вторник 10:00, рабочее время', '2026-11-24 10:00', null],
  ['суббота 16:59, рабочее время', '2026-11-28 16:59', null],
  ['понедельник 06:30, до начала дня: сегодня в 08:00', '2026-11-23 06:30', ['today', '2026-11-23 08:00']],
  ['вторник 21:00: завтра в 08:00', '2026-11-24 21:00', ['tomorrow', '2026-11-25 08:00']],
  ['пятница 20:00 ровно: завтра (суббота) в 09:00', '2026-11-27 20:00', ['tomorrow', '2026-11-28 09:00']],
  ['суббота 18:00: в понедельник в 08:00', '2026-11-28 18:00', ['mon', '2026-11-30 08:00']],
  ['воскресенье 12:00: завтра в 08:00', '2026-11-29 12:00', ['tomorrow', '2026-11-30 08:00']],
] as const)('сотрудник ответит: %s', (_name, now, expected) => {
  const found = staffReturn(at(now), TASHKENT_DEFAULT);
  expect(found && [found.day, found.at.toISOString()]).toEqual(expected && [expected[0], at(expected[1]).toISOString()]);
});

test('праздники подряд: день недели, а через неделю и дальше дата', () => {
  const holidays: WorkCalendar = { ...TASHKENT_DEFAULT, holidays: ['2026-11-30', '2026-12-01'] };
  // Суббота 18:00, понедельник и вторник праздники: в среду.
  expect(staffReturn(at('2026-11-28 18:00'), holidays)).toEqual({ day: 'wed', at: at('2026-12-02 08:00') });
  const long: WorkCalendar = { ...TASHKENT_DEFAULT, holidays: ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05'] };
  expect(staffReturn(at('2026-11-28 18:00'), long)).toEqual({ day: 'date', at: at('2026-12-07 08:00') });
});

test('день "сотрудник ответит" в поясе клиента: тот же момент из Нью-Йорка уже "завтра", а не "в понедельник" (решение 0313)', () => {
  // Суббота 28.11 18:00 по Ташкенту, начало работы понедельник 30.11 08:00 по Ташкенту.
  const now = at('2026-11-28 18:00');
  const start = at('2026-11-30 08:00');
  expect(returnDayIn(now, start, 'Asia/Tashkent')).toBe('mon');
  // В Нью-Йорке это суббота 08:00 и воскресенье 22:00.
  expect(returnDayIn(now, start, 'America/New_York')).toBe('tomorrow');
  expect(returnDayIn(now, now, 'Europe/Berlin')).toBe('today');
});

test('круглосуточная работа: текста "вне рабочего времени" нет', () => {
  expect(staffReturn(at('2026-11-29 03:00'), '24x7')).toBeNull();
});

test('у каждого дня текста "чего ждать" есть перевод на трёх языках', () => {
  for (const locale of ['ru', 'en', 'uz']) {
    const messages = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8'));
    const days = messages.client.expect.days;
    expect(Object.keys(days).sort(), locale).toEqual(['date', 'fri', 'mon', 'sat', 'sun', 'thu', 'today', 'tomorrow', 'tue', 'wed'].sort());
    expect(messages.client.expect.offHours, locale).toContain('{day}');
    expect(messages.client.expect.offHours, locale).toContain('{time}');
  }
});
