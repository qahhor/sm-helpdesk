'use server';

import { setContextLinks } from '@/modules/hdk/api/context-help';
import { isHdkError } from '@/modules/hdk/api/errors';
import { requireStaffActor } from '@/modules/hdu/api';
import type { BindingSaveResult } from '../ContextBindingsForm';

export async function saveContextBindingsAction(number: number, links: unknown, expectedLinks: unknown): Promise<BindingSaveResult> {
  const staff = await requireStaffActor();
  try {
    await setContextLinks(staff, { number, links, expectedLinks });
    return 'saved';
  } catch (error) {
    if (!isHdkError(error)) throw error;
    if (error.code === 'conflict') return 'conflict';
    if (error.code === 'invalid_input') return 'invalid';
    if (error.code === 'forbidden' || error.code === 'not_found') return 'forbidden';
    return 'failed';
  }
}
