// Модуль hdt: значок канала у сообщения в ленте сотрудника (веха CA, поток Б, задача Б1; CH-53; решение 0296, ответ 5;
// план CA, решение 8). Чистые функции без базы. Сообщение клиента получает значок своего источника; сообщение портала
// или виджета, написанное, пока обращение было в живом режиме, получает значок "чат": источник сообщения и политика
// RLS не меняются (решение 0268, отступление 2), метка вычисляется при показе по событиям режима (hdt_ticket_events,
// вид mode). Ответ сотрудника получает значок канала, в который он ушёл; без доставки значок портала. Заметка без значка.

export const CHANNEL_ICONS = ['portal', 'widget_web', 'widget_mobile', 'email', 'telegram', 'whatsapp', 'chat', 'phone', 'staff', 'test'] as const;
export type ChannelIcon = (typeof CHANNEL_ICONS)[number];

export type TicketModeValue = 'async' | 'live';
/** Смена режима обращения: время и новый режим (from: прежний, по нему восстанавливается режим до первой смены). */
export type ModeChange = { at: Date; from: TicketModeValue; to: TicketModeValue };

/** Канал доставки ответа (hdn_outbox.channel) в значок. */
const DELIVERY_ICON: Record<string, ChannelIcon> = { telegram: 'telegram', whatsapp: 'whatsapp', webchat: 'chat', test: 'test' };
/** Источники, которые в живом режиме показываются как чат (решение 0268: сообщения живого чата пишутся с ними). */
const LIVE_SOURCES = new Set(['portal', 'widget_web', 'widget_mobile']);

/** Режим обращения в момент времени. Смена в тот же момент уже действует. Смен не было: текущий режим. */
export function modeAt(when: Date, changes: readonly ModeChange[], current: TicketModeValue): TicketModeValue {
  if (changes.length === 0) return current;
  const sorted = [...changes].sort((a, b) => a.at.getTime() - b.at.getTime());
  let mode = sorted[0]!.from;
  for (const change of sorted) {
    if (change.at.getTime() > when.getTime()) break;
    mode = change.to;
  }
  return mode;
}

export function channelIconOf(
  message: { authorType: string; isInternal: boolean; source: string; delivery: { channel: string } | null; createdOn: Date },
  changes: readonly ModeChange[],
  current: TicketModeValue,
): ChannelIcon | null {
  if (message.isInternal) return null;
  if (message.authorType !== 'client') return message.delivery ? (DELIVERY_ICON[message.delivery.channel] ?? 'portal') : 'portal';
  if (LIVE_SOURCES.has(message.source) && modeAt(message.createdOn, changes, current) === 'live') return 'chat';
  return (CHANNEL_ICONS as readonly string[]).includes(message.source) ? (message.source as ChannelIcon) : 'portal';
}
