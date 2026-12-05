import 'server-only';
import * as z from 'zod';
import type { SystemActor } from '@/db/with-actor';
import { cleanupInbound as cleanup, processInbound as process } from '../core/inbound';
import type { InboundResult } from '../pref';

// Модуль hdh, слой api: задачи фонового процесса. channel.inbound разбирает одно событие (CH-13), ночная очистка
// удаляет сырые события старше 30 дней (C-T7).

export async function processInbound(actor: SystemActor, inboundId: string): Promise<InboundResult | null> {
  return process(actor, z.uuid().parse(inboundId));
}

export async function cleanupInbound(actor: SystemActor, now: Date): Promise<number> {
  return cleanup(actor, now);
}
