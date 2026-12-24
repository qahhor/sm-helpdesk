import { expect, test } from 'vitest';
import { AGENTS, directory, fromParams, href, matchesTool } from '@/app/[locale]/(agent)/agent/settings/agents/directory';

const tokens = [
  { name: 'Импорт', state: 'expired', writeTools: 1, isEventParent: false, allowedIps: ['192.0.2.123'] },
  { name: 'Отчёт', state: 'active', writeTools: 1, isEventParent: true },
  { name: 'Чтение', state: 'active', writeTools: 0, isEventParent: false },
  { name: 'Отчёт 2', state: 'revoked', writeTools: 1, isEventParent: false },
] as const;

test('реестр различает права действующих токенов и прежние права', () => {
  const result = directory([...tokens], fromParams({ view: 'write' }));
  expect(result.rows).toEqual([tokens[1]]);
  expect(result.counts).toEqual({ all: 4, active: 2, revoked: 1, expired: 1, write: 1, events: 1 });
  expect(directory([...tokens], fromParams({ view: 'events' })).rows).toEqual([tokens[1]]);
});

test('счётчики учитывают имя, поиск не раскрывает служебные поля', () => {
  const result = directory([...tokens], fromParams({ find: 'Отчёт', view: 'revoked' }));
  expect(result.rows).toEqual([tokens[3]]);
  expect(result.counts.all).toBe(2);
  expect(directory([...tokens], fromParams({ find: '192.0.2.123' })).rows).toEqual([]);
});

test('переход сохраняет только имя и известный фильтр', () => {
  expect(href(fromParams({ view: 'untrusted', error: 'x', token: 'x' }))).toBe(AGENTS);
  const query = fromParams({ view: 'write', find: 'A&B', cursor: 'x' });
  expect(href(query, '123')).toBe(AGENTS + '/123?find=A%26B&view=write');
});

test('поиск права по смыслу и машинному коду', () => {
  const option = { label: 'Поиск обращений', value: 'search_tickets' };
  expect(matchesTool(option, '  ПОИСК ')).toBe(true);
  expect(matchesTool(option, 'search_tic')).toBe(true);
  expect(matchesTool(option, 'черновик')).toBe(false);
});
