'use server';

import { findReleaseWork } from '@/modules/hdk/api/release-work';
import { isHdkError } from '@/modules/hdk/api/errors';
import { saveReleaseDraft } from '@/modules/hdk/api/release-editor';
import { getReleaseItemSuggestion, requestReleaseItems } from '@/modules/hdk/api/release-ai';
import { requireStaffActor } from '@/modules/hdu/api';

export async function saveReleaseAction(input: unknown) {
  const staff = await requireStaffActor();
  try {
    return { ok: true as const, ...await saveReleaseDraft(staff, input) };
  } catch (error) {
    if (!isHdkError(error)) throw error;
    return { ok: false as const, reason: error.code };
  }
}

export async function requestReleaseItemsAction(input: unknown) {
  const staff = await requireStaffActor();
  try {
    return { ok: true as const, ...await requestReleaseItems(staff, input) };
  } catch (e) {
    if (!isHdkError(e)) throw e;
    return { ok: false as const };
  }
}

export async function releaseSuggestionAction(jobId: string) {
  return getReleaseItemSuggestion(await requireStaffActor(), { jobId });
}

export async function lookupReleaseWork(input: unknown) {
  const staff = await requireStaffActor({ roles: ['product','admin'] });
  return findReleaseWork(staff, input);
}
