import 'server-only';
import * as z from 'zod';
import type { StaffActor } from '@/db/with-actor';
import { type ReplyChannelChoice, type ReplyChannelOption, replyChannelChoice as choiceTx } from '../core/outgoing';

// Модуль hdh, слой api: каналы для поля ответа на странице обращения сотрудника (ТЗ 19.14; CH-11).

export type { ReplyChannelChoice, ReplyChannelOption };

const input = z.object({ ticketId: z.uuid(), authorId: z.uuid(), lastClientFromChannel: z.boolean(), visibility: z.enum(['org', 'private']).optional(), orgId: z.uuid().optional() }).strict();

export async function replyChannelChoice(actor: StaffActor, value: { ticketId: string; authorId: string; lastClientFromChannel: boolean; visibility?: 'org' | 'private'; orgId?: string }): Promise<ReplyChannelChoice> {
  return choiceTx(actor, input.parse(value));
}
