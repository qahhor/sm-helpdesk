'use server';

import { revalidatePath } from 'next/cache';
import * as z from 'zod';
import { LOCALES } from '@/i18n/locales';
import { publishRelease } from '@/modules/hdk/api/release-publication';
import { HdkError } from '@/modules/hdk/api/errors';
import { requireStaffActor } from '@/modules/hdu/api';

export async function publishReleaseAction(locale: string, releaseId: string, revision: number): Promise<'failed' | 'notReady' | 'conflict' | 'audienceConflict' | 'success'> {
  const staff = await requireStaffActor({ roles: ['product', 'admin'] });
  if (!z.enum(LOCALES).safeParse(locale).success) return 'failed';
  try {
    await publishRelease(staff, { releaseId, revision });
  } catch (error) {
    if (!(error instanceof HdkError)) throw error;
    if (error.code === 'release_audience_conflict') return 'audienceConflict';
    return error.code === 'not_ready' ? 'notReady' : error.code === 'conflict' ? 'conflict' : 'failed';
  }
  revalidatePath(`/${locale}/agent/releases`);
  return 'success';
}
