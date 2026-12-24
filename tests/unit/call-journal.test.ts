import { expect, test } from 'vitest';
import { callHref, callLocation, ticketInput } from '@/app/[locale]/(agent)/agent/calls/journal';

test('поиск, период и направление сохраняются при смене фильтра и страницы', () => {
  const state = callLocation({ q: ' sup-1041 ', direction: 'in', days: '7', filter: 'missed', page: '2' });
  expect(state).toEqual({ filter: 'missed', page: 2, q: 'SUP-1041', direction: 'in', days: 7 });
  expect(callHref(state, { filter: 'mine', page: 1 })).toBe('/agent/calls?filter=mine&q=SUP-1041&direction=in&days=7');
  expect(callHref(callLocation({ page: '1.5', direction: 'bad', filter: 'bad', days: '55' }))).toBe('/agent/calls');
  expect(callLocation({ q: '07' }).q).toBe('07');
});

test('в ссылки не попадают полные телефоны, посторонние адреса и произвольные параметры', () => {
  for (const q of ['+998 90 000 00 00', '998900000000', '//host', '12&done=bound']) {
    expect(callHref(callLocation({ q }))).toBe('/agent/calls');
  }
  expect(ticketInput(' #1041 ')).toBe(1041);
  expect(ticketInput('sup-1041')).toBe(1041);
  expect(ticketInput('1e2')).toBeNull();
  expect(ticketInput('0')).toBeNull();
});
