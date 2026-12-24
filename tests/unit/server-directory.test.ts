import { expect, test } from 'vitest';
import { directory, filterSuffix, filtersFrom, pushState, serverTab } from '@/app/[locale]/(agent)/agent/settings/servers/directory';

const rows = [
  { name: 'Облако', code: 'cloud', baseUrl: 'https://one.example', state: 'active', lastCheck: null },
  { name: 'Запад', code: 'west', baseUrl: 'https://second.example', state: 'active', lastCheck: { ok: false } },
  { name: 'Восток', code: 'east', baseUrl: 'https://third.example', state: 'passive', lastCheck: { ok: true } },
];

test('доступ и результат последней проверки независимы', () => {
  const all = directory(rows, filtersFrom({}));
  expect(all.counts).toEqual({ all: 3, active: 2, passive: 1, fail: 1, never: 1, ok: 1 });
  expect(directory(rows, filtersFrom({ view: 'never' })).rows).toEqual([rows[0]]);
  expect(directory(rows, filtersFrom({ view: 'ok' })).rows).toEqual([rows[2]]);
  expect(directory(rows, filtersFrom({ view: 'fail', find: 'SECOND.example' })).rows).toEqual([rows[1]]);
  expect(directory(rows, filtersFrom({ view: 'passive', find: 'cloud' })).rows).toEqual([]);
});

test('возврат к поиску переносит только разрешённые параметры', () => {
  expect(filterSuffix(filtersFrom({ find: 'Облако', view: 'active', done: 'checked' }))).toBe('&find=%D0%9E%D0%B1%D0%BB%D0%B0%D0%BA%D0%BE&view=active');
  expect(filterSuffix(filtersFrom({ view: 'constructor', find: ['x'] }))).toBe('');
  expect(serverTab('push')).toBe('push');
  expect(serverTab('https://example.org')).toBe('login');
});

test('адрес push и наличие секрета проверяются раздельно', () => {
  expect(pushState('', true)).toBe('off');
  expect(pushState('https://example.org', false)).toBe('missing');
  expect(pushState('https://example.org', true)).toBe('configured');
});
