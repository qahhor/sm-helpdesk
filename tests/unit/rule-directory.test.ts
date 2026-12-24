import { expect, test } from 'vitest';
import { ruleDirectory, ruleFilters, ruleQuery } from '@/app/[locale]/(agent)/agent/settings/rules/directory';

const events = ['ticket_created', 'priority_changed', 'client_replied'];
const rows = [
  { rule: { event: 'ticket_created', pcode: 'builtin_p1', isEnabled: true }, terms: ['Дежурный', 'P1'], extra: ['priority_changed'], attention: false },
  { rule: { event: 'client_replied', pcode: null, isEnabled: true }, terms: ['Оценка'], extra: [], attention: true },
  { rule: { event: 'ticket_created', pcode: null, isEnabled: false }, terms: ['Сменить очередь', 'P2'], extra: [], attention: true },
];
const list = (params: Record<string, unknown>) => ruleDirectory(rows, ruleFilters(params, events), events);

test('одно правило с двумя событиями не удваивает счётчики и находится по коду', () => {
  expect(list({}).counts).toEqual({ all: 3, enabled: 2, disabled: 1, attention: 2 });
  const result = list({ event: 'priority_changed', find: 'builtin_p1' });
  expect(result.shown).toBe(1);
  expect(result.sections).toHaveLength(1);
  expect(result.sections[0]?.extra[0]?.rule.pcode).toBe('builtin_p1');
});

test('фильтры сохраняют номера внутри события и отличают неполную выдачу', () => {
  const result = list({ find: 'очередь', state: 'attention' });
  expect(result.sections[0]).toMatchObject({ partial: true, own: [{ position: 2 }] });
  expect(list({ state: 'disabled' }).sections[0]?.own[0]?.position).toBe(2);
  expect(list({ event: 'ticket_created' }).sections[0]?.partial).toBe(false);
  expect(list({ find: 'p2', state: 'enabled' }).shown).toBe(0);
});

test('возврат в список принимает только фильтры из справочника', () => {
  const filters = ruleFilters({ find: 'P1 & P2', event: 'bad', state: ['disabled'], next: '//example.com' }, events);
  expect(ruleQuery(filters, { done: 'saved' })).toBe('?done=saved&find=P1+%26+P2');
  expect(ruleQuery(ruleFilters({ state: 'attention', event: 'client_replied' }, events))).toBe('?event=client_replied&state=attention');
});
