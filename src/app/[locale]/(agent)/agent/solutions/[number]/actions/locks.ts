'use server';

import { isHdkError } from '@/modules/hdk/api/errors';
import { declineHandover, forceReleaseLock, handOverDraft, heartbeatLock, type HeartbeatOutcome, type LockState, lockStatus, requestHandover } from '@/modules/hdk/api/locks';
import { requireStaffActor } from '@/modules/hdu/api';

// Действия блокировки черновика (веха K1, задача 3; KB-45): сигнал редактора, состояние, просьба передать, передача и
// отказ, снятие чужой блокировки управляющим (решение 0209). Права, данные и уровень в пространстве проверяет модуль hdk; страница получает итог кодом.

export type LockActionResult<T> = { ok: true; result: T } | { ok: false; code: string };

async function attempt<T>(run: () => Promise<T>): Promise<LockActionResult<T>> {
  try {
    return { ok: true, result: await run() };
  } catch (error) {
    if (!isHdkError(error)) throw error;
    return { ok: false, code: error.code };
  }
}

type Ref = { number: number; locale: string };

export async function heartbeatLockAction(input: Ref): Promise<LockActionResult<HeartbeatOutcome>> {
  const staff = await requireStaffActor();
  return attempt(() => heartbeatLock(staff, input));
}

export async function lockStatusAction(input: Ref): Promise<LockActionResult<LockState>> {
  const staff = await requireStaffActor();
  return attempt(() => lockStatus(staff, input));
}

export async function requestHandoverAction(input: Ref): Promise<LockActionResult<{ status: 'requested' | 'free' | 'mine' }>> {
  const staff = await requireStaffActor();
  return attempt(() => requestHandover(staff, input));
}

export async function handOverAction(input: Ref): Promise<LockActionResult<{ status: 'handed_over' | 'not_holder' | 'no_request' }>> {
  const staff = await requireStaffActor();
  return attempt(() => handOverDraft(staff, input));
}

export async function declineHandoverAction(input: Ref): Promise<LockActionResult<{ status: 'declined' | 'not_holder' | 'no_request' }>> {
  const staff = await requireStaffActor();
  return attempt(() => declineHandover(staff, input));
}

export async function forceReleaseAction(input: Ref): Promise<LockActionResult<{ status: 'released' | 'free' | 'mine' }>> {
  const staff = await requireStaffActor();
  return attempt(() => forceReleaseLock(staff, input));
}
