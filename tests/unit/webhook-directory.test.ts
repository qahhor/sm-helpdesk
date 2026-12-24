import { expect, test } from 'vitest';
import { deliveryPhase, directory, fromParams, href } from '@/app/[locale]/(agent)/agent/settings/webhooks/directory';

const rows = [
  { name: 'Сервис', url: 'https://service.example/hooks', isEnabled: true, events: ['ticket_created'], failing: false },
  { name: 'Оценка', url: 'https://score.example', isEnabled: false, events: ['rated'], failing: false },
  { name: 'Склад', url: 'https://sync.example', isEnabled: true, events: [], failing: true },
];
const label = (key: string) => key === 'rated' ? 'Клиент поставил оценку' : 'Обращение создано';

test('подписка, включение и сбой независимы, поиск охватывает подписи и коды', () => {
  const result = directory(rows, fromParams({ view: 'failing' }), label);
  expect(result.counts).toEqual({ all: 3, enabled: 2, disabled: 1, failing: 1, rules: 1 });
  expect(result.rows).toEqual([rows[2]]);
  expect(directory(rows, fromParams({ find: 'Обращение создано' }), label).rows).toEqual([rows[0]]);
  expect(directory(rows, fromParams({ find: 'rated', view: 'disabled' }), label).rows).toEqual([rows[1]]);
  expect(directory(rows, fromParams({ find: 'sync.example' }), label).counts.rules).toBe(1);
});

test('переход в карточку, отбор и возврат ограничены известными параметрами', () => {
  const selection = fromParams({ view: 'rules', find: 'one & two', status: 'failed', tab: 'settings', cursor: 'invalid', done: 'saved' });
  expect(href(selection)).toBe('/agent/settings/webhooks?find=one+%26+two&view=rules');
  expect(href(selection, 'id')).toBe('/agent/settings/webhooks/id?find=one+%26+two&view=rules&tab=settings');
  expect(href({ ...selection, tab: 'log' }, 'id')).toContain('&status=failed');
  expect(href(fromParams({ tab: 'constructor', view: 'other', status: 'other', find: ['y'] }), 'id')).toBe('/agent/settings/webhooks/id');
});

test('очередь после попытки отличима от новой отправки, конечный исход имеет приоритет', () => {
  expect(deliveryPhase({status: 'queued', attempts: 0})).toBe('queued');
  expect(deliveryPhase({status: 'queued', attempts: 1})).toBe('retry');
  expect(deliveryPhase({status: 'failed', attempts: 6})).toBe('failed');
  expect(deliveryPhase({status: 'sent', attempts: 6})).toBe('sent');
});
