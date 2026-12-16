import { expect, test } from 'vitest';
import en from '../../messages/en.json';
import ru from '../../messages/ru.json';
import uz from '../../messages/uz.json';

// "Настройки > Каналы" по вкладкам видов каналов (план U1, решение 8, шаг U1-5; решение 0305): вкладка из адреса,
// иначе по коду итога или ошибки действия, иначе "Все каналы". Сотрудник поддержки видит только группы.
const { CHANNEL_TABS, channelTabsFor, channelsTabOf } = await import('@/app/[locale]/(agent)/agent/settings/channels/tabs');

test('вкладки каналов: состав и порядок по роли', () => {
  expect(CHANNEL_TABS).toEqual(['accounts', 'telegram', 'groups', 'whatsapp', 'site', 'telephony', 'recording']);
  expect(channelTabsFor(true)).toEqual(CHANNEL_TABS);
  expect(channelTabsFor(false)).toEqual(['groups']);
});

test('вкладка каналов из адреса, иначе по итогу сохранения, иначе "Все каналы"', () => {
  expect(channelsTabOf({ tab: 'whatsapp' }, true)).toBe('whatsapp');
  expect(channelsTabOf({ tab: 'groups', done: 'billing' }, true)).toBe('groups');
  expect(channelsTabOf({}, true)).toBe('accounts');
  expect(channelsTabOf({ tab: 'нет', done: 'нет', error: 'нет' }, true)).toBe('accounts');
  const byDone: Record<string, string> = {
    status: 'accounts',
    telegram: 'telegram',
    site: 'site',
    templates: 'whatsapp',
    billing: 'whatsapp',
    pbx: 'telephony',
    extension: 'telephony',
    recording: 'recording',
    groupLinked: 'groups',
    groupUnlinked: 'groups',
    groupLang: 'groups',
  };
  for (const [done, tab] of Object.entries(byDone)) expect(channelsTabOf({ done }, true), done).toBe(tab);
});

test('вкладка каналов после отказа: своя у кодов вида канала, иначе "Все каналы"', () => {
  const byError: Record<string, string> = {
    telegram_off: 'telegram',
    telegram_unavailable: 'telegram',
    telegram_privacy_off: 'telegram',
    whatsapp_unavailable: 'whatsapp',
    pbx_off: 'telephony',
    extension_taken: 'telephony',
    group_unavailable: 'groups',
    group_forbidden: 'groups',
    group_bot_admin: 'groups',
    forbidden: 'accounts',
    stale_session: 'accounts',
    invalid_input: 'accounts',
  };
  for (const [error, tab] of Object.entries(byError)) expect(channelsTabOf({ error }, true), error).toBe(tab);
  // Действие записи помечает итог at=recording: любой отказ показывается на вкладке записи.
  expect(channelsTabOf({ error: 'invalid_input', at: 'recording' }, true)).toBe('recording');
  expect(channelsTabOf({ error: 'warning_required', at: 'recording' }, true)).toBe('recording');
});

test('вкладка каналов: подтверждение выключения и выбор организации группы', () => {
  expect(channelsTabOf({ confirm: 'acc-1' }, true)).toBe('accounts');
  // Ссылка из сообщения бота в группе (?group=...#groups) и поиск организации открывают группы.
  expect(channelsTabOf({ group: 'thread-1' }, true)).toBe('groups');
  expect(channelsTabOf({ group: 'thread-1', gq: 'ООО' }, true)).toBe('groups');
});

test('сотрудник поддержки всегда на вкладке групп', () => {
  expect(channelsTabOf({}, false)).toBe('groups');
  expect(channelsTabOf({ tab: 'telephony', done: 'billing' }, false)).toBe('groups');
});

test('подписи вкладок каналов на трёх языках', () => {
  for (const messages of [ru, uz, en]) {
    const tabs = messages.agent.settings.channels.tabs as Record<string, string>;
    expect(typeof tabs.label).toBe('string');
    for (const key of CHANNEL_TABS) expect(tabs[key], key).toBeTruthy();
  }
});

test('переименование и удаление канала открывают "Все каналы" (HDH1, Б10)', () => {
  expect(channelsTabOf({ rename: 'a' }, true)).toBe('accounts');
  expect(channelsTabOf({ remove: 'a' }, true)).toBe('accounts');
  expect(channelsTabOf({ done: 'renamed' }, true)).toBe('accounts');
  expect(channelsTabOf({ done: 'deleted' }, true)).toBe('accounts');
  expect(channelsTabOf({ error: 'channel_in_use' }, true)).toBe('accounts');
});
