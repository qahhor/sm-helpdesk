'use server';

import { isHdkError } from '@/modules/hdk/api/errors';
import { compareVersions, rollbackVersion, type RollbackOutcome, startEdit, type StartEditOutcome, type VersionComparison, versionDiff } from '@/modules/hdk/api/versions';
import { requireStaffActor } from '@/modules/hdu/api';

// Действия версий редактора (веха K1, задача 2): "Править", "Что изменилось", сравнение двух версий и откат. Права,
// данные и уровень в пространстве проверяет модуль hdk; страница получает итог кодом.

export type VersionActionResult<T> = { ok: true; result: T } | { ok: false; code: string };

async function attempt<T>(run: () => Promise<T>): Promise<VersionActionResult<T>> {
  try {
    return { ok: true, result: await run() };
  } catch (error) {
    if (!isHdkError(error)) throw error;
    return { ok: false, code: error.code };
  }
}

export async function startEditAction(input: { number: number; locale: string }): Promise<VersionActionResult<StartEditOutcome>> {
  const staff = await requireStaffActor();
  return attempt(() => startEdit(staff, input));
}

export async function versionDiffAction(input: { number: number; locale: string }): Promise<VersionActionResult<VersionComparison | null>> {
  const staff = await requireStaffActor();
  return attempt(() => versionDiff(staff, input));
}

export async function compareVersionsAction(input: { number: number; locale: string; from: string; to: string }): Promise<VersionActionResult<VersionComparison | null>> {
  const staff = await requireStaffActor();
  return attempt(() => compareVersions(staff, input));
}

export async function rollbackVersionAction(input: { number: number; locale: string; versionId: string; followUpReviewerId: string }): Promise<VersionActionResult<RollbackOutcome>> {
  const staff = await requireStaffActor();
  return attempt(() => rollbackVersion(staff, input));
}
