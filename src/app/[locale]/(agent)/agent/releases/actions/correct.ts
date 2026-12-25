'use server';

import { HdkError } from '@/modules/hdk/api/errors';
import { correctReleaseText } from '@/modules/hdk/api/release-correction';
import { requireStaffActor } from '@/modules/hdu/api';

/** Исправление текста опубликованного релиза (план HDK3, Г2). Данные и права проверяет модуль hdk. */
export async function correctReleaseAction(input: unknown): Promise<'success' | 'conflict' | 'invalid_input' | 'failed'> {
  const staff = await requireStaffActor({ roles: ['product', 'admin'] });
  try {
    await correctReleaseText(staff, input);
    return 'success';
  } catch (error) {
    if (!(error instanceof HdkError)) throw error;
    return error.code === 'conflict' || error.code === 'invalid_input' ? error.code : 'failed';
  }
}
