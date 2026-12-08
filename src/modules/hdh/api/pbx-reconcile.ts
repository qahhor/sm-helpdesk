import 'server-only';
import type { SystemActor } from '@/db/with-actor';
import { reconcileAfterSilence as afterSilence, reconcilePbxCalls as reconcile, type ReconcileResult } from '../core/pbx-reconcile';

// Модуль hdh, слой api: сверка журнала звонков АТС после сбоя (веха C7, поток Д, пункт 2; решение 0277). Лёгкий
// файл для команды консоли hub telephony:reconcile и ежеминутного обхода каналов: без разбора событий.

export type { ReconcileResult, ReconcileStatus } from '../core/pbx-reconcile';

/** Сверка журнала: окно от последнего принятого события АТС (или hours часов от текущего момента), не больше суток. */
export async function reconcilePbxCalls(actor: SystemActor, now: Date, opts: { hours?: number } = {}): Promise<ReconcileResult> {
  if (actor.type !== 'system') throw new Error('Сверку журнала звонков выполняет только система');
  return reconcile(actor, now, opts);
}

/** Обход: сверка после 15 минут без событий АТС, не чаще раза в 15 минут. */
export async function reconcileAfterSilence(actor: SystemActor, now: Date): Promise<ReconcileResult> {
  if (actor.type !== 'system') throw new Error('Сверку журнала звонков выполняет только система');
  return afterSilence(actor, now);
}
