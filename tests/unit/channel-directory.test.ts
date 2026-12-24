import { expect, test } from 'vitest';
import { channelDirectory, channelFilters, channelQuery, needsReview } from '@/app/[locale]/(agent)/agent/settings/channels/directory';

const items = [
  { kind: 'telegram_bot', name: 'Продажи', status: 'active', check: { kind: 'telegram', checkedOn: null, privacyOff: false } },
  { kind: 'pbx', name: 'Горячая линия', status: 'active', check: { kind: 'recording', on: false } },
  { kind: 'pbx', name: 'Архив', status: 'disabled', check: null },
  { kind: 'whatsapp_number', name: 'Продажи', status: 'active', check: { kind: 'templates', approved: 0 } },
] as const;
const directory = (input: Record<string, string>) => channelDirectory([...items], channelFilters(input), item => [item.name, item.kind === 'pbx' ? 'Телефония' : '']);

test('состояние аккаунта отделено от проверки, отключённая запись не является ошибкой', () => {
  const { rows, counts } = directory({ state: 'review' });
  expect(counts).toEqual({ all: 4, active: 3, disabled: 1, review: 2 });
  expect(rows.map(row => row.kind)).toEqual(['telegram_bot', 'whatsapp_number']);
  expect(needsReview({ status: 'disabled', check: items[0].check })).toBe(false);
  expect(needsReview({ status: 'active', check: { kind: 'telegram', privacyOff: true, checkedOn: new Date() } })).toBe(true);
});

test('поиск и фильтры применяются вместе, счётчики отражают найденные аккаунты', () => {
  expect(directory({ find: 'телефония', state: 'disabled' }).rows).toEqual([items[2]]);
  expect(directory({ kind: 'whatsapp_number', find: 'продажи' }).counts.all).toBe(1);
  expect(directory({ find: 'несуществующее' }).rows).toEqual([]);
});

test('в адрес возвращаются только допустимые фильтры, без секретов и команд', () => {
  expect(channelQuery(channelFilters({ token: 'private', tab: 'site', find: ' А & Б ', state: 'active', kind: 'pbx' }))).toBe('find=%D0%90+%26+%D0%91&kind=pbx&state=active');
  expect(channelQuery(channelFilters({ kind: ['test'], state: 'unknown', remove: 'other' }))).toBe('');
});
