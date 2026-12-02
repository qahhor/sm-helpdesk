'use server';

import { isHdkError } from '@/modules/hdk/api/errors';
import { requestLinkCheck } from '@/modules/hdk/api/link-checks';
import { requireStaffActor } from '@/modules/hdu/api';

// "Проверить ссылки" (веха K5, задача 12; UX-W-19, решение 18 плана K5): права (автор), версию и очередь проверяет
// модуль hdk; итог кодом, панель обновляет страницу сама.

export async function requestLinkCheckAction(input: { number: number; locale: string; versionId: string }): Promise<{ ok: boolean }> {
  const staff = await requireStaffActor();
  try {
    await requestLinkCheck(staff, input);
    return { ok: true };
  } catch (error) {
    if (!isHdkError(error)) throw error;
    return { ok: false };
  }
}
