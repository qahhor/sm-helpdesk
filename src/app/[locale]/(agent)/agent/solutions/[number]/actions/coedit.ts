'use server';

import { isHdkError } from '@/modules/hdk/api/errors';
import { draftPresence, leaveDraft, type PresenceOutcome } from '@/modules/hdk/api/coedit';
import { requireStaffActor } from '@/modules/hdu/api';

// Действия правки статьи вдвоём (план EXT1-4, шаг 4c; решение 0346): сигнал присутствия с занятым блоком и выход.
// Права, уровень в пространстве и данные проверяет модуль hdk; страница получает итог кодом.

export type CoeditActionResult<T> = { ok: true; result: T } | { ok: false; code: string };

async function attempt<T>(run: () => Promise<T>): Promise<CoeditActionResult<T>> {
  try {
    return { ok: true, result: await run() };
  } catch (error) {
    if (!isHdkError(error)) throw error;
    return { ok: false, code: error.code };
  }
}

export async function presenceAction(input: { number: number; locale: string; blockId: string | null; knownRevision: string | null; mode: 'look' | 'edit' | 'join' }): Promise<CoeditActionResult<PresenceOutcome>> {
  const staff = await requireStaffActor();
  return attempt(() => draftPresence(staff, input));
}

export async function leaveDraftAction(input: { number: number; locale: string }): Promise<CoeditActionResult<void>> {
  const staff = await requireStaffActor();
  return attempt(() => leaveDraft(staff, input));
}
