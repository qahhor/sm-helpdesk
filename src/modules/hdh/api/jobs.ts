import 'server-only';
import * as z from 'zod';
import type { SystemActor } from '@/db/with-actor';
import { senderOrg } from '@/modules/hdu/api/guests';
import { guestCallNumbers } from '@/modules/hdu/api/person-card';
import { closeStuckCalls } from '../core/calls';
import { finishGroupMoves } from '../core/groups';
import { moveGuestCallsTx } from '../core/history';
import { cleanupInbound as cleanup, processInbound as process, requeueStaleInbound as requeue, resolveStalePending as resolvePending } from '../core/inbound';
import type { InboundResult } from '../pref';
import { logEvent } from '@/lib/log';
import { reconcileAfterSilence, reconcilePbxCalls } from './pbx-reconcile';
import { checkTelegramBacklog } from './telegram-backlog';
import { checkTelegramPrivacy } from './telegram-privacy';
import { checkPbxSilence as pbxSilence, type PbxSilenceResult } from '../core/pbx-silence';

export { checkTelegramBacklog, checkTelegramPrivacy, reconcilePbxCalls };

/** Сигнал pbx_silent: 30 рабочих минут без событий АТС (веха CA, задача Б7; решение 0312). */
export async function checkPbxSilence(actor: SystemActor, now: Date): Promise<PbxSilenceResult> {
  if (actor.type !== 'system') throw new Error('Проверку тишины АТС выполняет только система');
  return pbxSilence(actor, now);
}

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
  // Смена организации группы, второй шаг которой не дошёл (HDH1, Б11): сбой не мешает остальному обходу.
  await finishGroupMoves(actor).catch((error: unknown) => logEvent('warn', 'channel.group_move_failed', { error: error instanceof Error ? error.message : 'ошибка' }));
  // Очередь недоставленных событий у Telegram (веха C7, поток Д): сбой проверки не мешает остальному обходу.
  await checkTelegramBacklog(actor, now).catch((error: unknown) => logEvent('warn', 'channel.telegram_backlog_check_failed', { error: error instanceof Error ? error.message : 'ошибка' }));
  // Сверка журнала звонков АТС после 15 минут без её событий (веха C7, поток Д, пункт 2): сбой не мешает обходу.
  await reconcileAfterSilence(actor, now).catch((error: unknown) => logEvent('warn', 'channel.pbx_reconcile_failed', { error: error instanceof Error ? error.message : 'ошибка' }));
  // Тишина АТС в рабочее время (веха CA, задача Б7): сигнал дежурным pbx_silent; сбой проверки не мешает обходу.
  await pbxSilence(actor, now).catch((error: unknown) => logEvent('warn', 'channel.pbx_silence_check_failed', { error: error instanceof Error ? error.message : 'ошибка' }));
  return requeued;
}

/** Сообщения, ждущие выбора обращения дольше суток, становятся новым обращением. */
export async function resolveStalePending(actor: SystemActor, now: Date): Promise<number> {
  return resolvePending(actor, now);
}

/**
 * Гость слит с пользователем (план C7, решение 12): звонки гостя переходят пользователю вместе с его обращениями.
 * Вызывается задачей слияния между переносом обращений и отметкой "применено": сбой повторится следующим шагом.
 * Организация звонка: та, в которой пользователь работает (как у подсказки по номеру). Итог: сколько звонков перешло.
 */
export async function moveGuestCalls(actor: SystemActor, guestUserId: string, userId: string): Promise<number> {
  if (actor.type !== 'system') throw new Error('Задачи фонового процесса выполняет только система');
  const guest = z.uuid().parse(guestUserId);
  const user = z.uuid().parse(userId);
  const [numbers, orgId] = await Promise.all([guestCallNumbers(guest), senderOrg(user, null)]);
  return moveGuestCallsTx(actor, { guestUserId: guest, userId: user, orgId, numbers });
}
