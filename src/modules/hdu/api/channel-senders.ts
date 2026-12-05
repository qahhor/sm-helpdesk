import 'server-only';
import * as z from 'zod';
import { type ChannelSender, resolveChannelSenderTx } from '../core/channel-senders';

// Модуль hdu, слой api: опознание отправителя сообщения из канала (ТЗ 19.6; веха C0). Узкий файл для разбора
// событий каналов в фоновом процессе.

export type { ChannelSender };

const input = z.object({
  kind: z.enum(['telegram', 'whatsapp', 'phone', 'webchat', 'test']),
  externalId: z.string().min(1).max(100),
  displayName: z.string().max(200).optional(),
});

export async function resolveChannelSender(value: { kind: 'telegram' | 'whatsapp' | 'phone' | 'webchat' | 'test'; externalId: string; displayName?: string }): Promise<ChannelSender> {
  const parsed = input.parse(value);
  return resolveChannelSenderTx({ kind: parsed.kind, externalId: parsed.externalId, ...(parsed.displayName !== undefined ? { displayName: parsed.displayName } : {}) });
}
