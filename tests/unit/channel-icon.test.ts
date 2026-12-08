import { expect, test } from 'vitest';
import { CHANNEL_ICONS, channelIconOf, modeAt } from '@/modules/hdt/channel-icon';

// Значок канала у сообщения в ленте сотрудника (веха CA, поток Б, задача Б1; CH-53; решение 0296, ответ 5; план CA,
// решение 8). Источник сообщения, канал доставки ответа и режим обращения на момент сообщения.

const at = (iso: string) => new Date(`2026-12-08T${iso}:00Z`);
const changes = [
  { at: at('10:00'), from: 'async' as const, to: 'live' as const },
  { at: at('10:30'), from: 'live' as const, to: 'async' as const },
];
const client = (source: string, time: string) => ({ authorType: 'client', isInternal: false, source, delivery: null, createdOn: at(time) });

test('режим на момент сообщения: до первой смены прежний, граница смены относится к новому режиму', () => {
  expect(modeAt(at('09:59'), changes, 'async')).toBe('async');
  expect(modeAt(at('10:00'), changes, 'async')).toBe('live');
  expect(modeAt(at('10:15'), changes, 'async')).toBe('live');
  expect(modeAt(at('10:30'), changes, 'async')).toBe('async');
  // Смен не было: текущий режим обращения (чат начался живым сразу).
  expect(modeAt(at('09:00'), [], 'live')).toBe('live');
});

test('сообщение клиента: значок по источнику; портал и виджет в живом режиме дают "чат"', () => {
  expect(channelIconOf(client('portal', '09:00'), changes, 'async')).toBe('portal');
  expect(channelIconOf(client('portal', '10:10'), changes, 'async')).toBe('chat');
  expect(channelIconOf(client('widget_web', '10:20'), changes, 'async')).toBe('chat');
  expect(channelIconOf(client('widget_mobile', '10:40'), changes, 'async')).toBe('widget_mobile');
  expect(channelIconOf(client('widget_web', '10:40'), changes, 'async')).toBe('widget_web');
  // Каналы со своим источником режима не меняют: Telegram в живом режиме остаётся Telegram.
  expect(channelIconOf(client('telegram', '10:10'), changes, 'async')).toBe('telegram');
  expect(channelIconOf(client('whatsapp', '09:00'), changes, 'async')).toBe('whatsapp');
  expect(channelIconOf(client('email', '10:10'), changes, 'async')).toBe('email');
  expect(channelIconOf(client('phone', '09:00'), changes, 'async')).toBe('phone');
  expect(channelIconOf(client('chat', '09:00'), changes, 'async')).toBe('chat');
  expect(channelIconOf(client('staff', '09:00'), changes, 'async')).toBe('staff');
  expect(channelIconOf(client('test', '09:00'), changes, 'async')).toBe('test');
});

test('ответ сотрудника: значок канала доставки, без доставки портал; заметка без значка', () => {
  const staff = (delivery: { channel: string } | null, isInternal = false) => ({ authorType: 'staff', isInternal, source: 'portal', delivery, createdOn: at('10:10') });
  expect(channelIconOf(staff({ channel: 'telegram' }), changes, 'async')).toBe('telegram');
  expect(channelIconOf(staff({ channel: 'whatsapp' }), changes, 'async')).toBe('whatsapp');
  expect(channelIconOf(staff({ channel: 'webchat' }), changes, 'async')).toBe('chat');
  expect(channelIconOf(staff({ channel: 'test' }), changes, 'async')).toBe('test');
  expect(channelIconOf(staff(null), changes, 'async')).toBe('portal');
  expect(channelIconOf(staff(null, true), changes, 'async')).toBeNull();
  // Ответ помощника без доставки виден клиенту в портале.
  expect(channelIconOf({ authorType: 'ai', isInternal: false, source: 'portal', delivery: null, createdOn: at('09:00') }, changes, 'async')).toBe('portal');
});

test('перечень значков совпадает с подписями: каждый вид получает строку messages', () => {
  expect([...CHANNEL_ICONS].sort()).toEqual(['chat', 'email', 'phone', 'portal', 'staff', 'telegram', 'test', 'whatsapp', 'widget_mobile', 'widget_web']);
});
