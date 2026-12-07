import 'server-only';
import * as z from 'zod';
import type { SystemActor } from '@/db/with-actor';
import { closeStuckCalls } from '../core/calls';
import { cleanupInbound as cleanup, processInbound as process, requeueStaleInbound as requeue, resolveStalePending as resolvePending } from '../core/inbound';
import type { InboundResult } from '../pref';

// Модуль hdh, слой api: задачи фонового процесса. channel.inbound разбирает одно событие (CH-13), ночная очистка
// удаляет сырые события старше 30 дней (C-T7).

export async function processInbound(actor: SystemActor, inboundId: string): Promise<InboundResult | null> {
  return process(actor, z.uuid().parse(inboundId));
}

export async function cleanupInbound(actor: SystemActor, now: Date): Promise<number> {
  return cleanup(actor, now);
}

/**
 * События без итога разбора старше 5 минут снова получают задачу (сообщение не теряется). Тем же обходом (раз в
 * минуту) закрываются зависшие звонки, по которым АТС не прислала завершение (веха C6). Итог: число событий.
 */
export async function requeueStaleInbound(actor: SystemActor, now: Date): Promise<number> {
  const requeued = await requeue(actor, now);
  await closeStuckCalls(actor, now);
  return requeued;
}

/** Сообщения, ждущие выбора обращения дольше суток, становятся новым обращением. */
export async function resolveStalePending(actor: SystemActor, now: Date): Promise<number> {
  return resolvePending(actor, now);
}
