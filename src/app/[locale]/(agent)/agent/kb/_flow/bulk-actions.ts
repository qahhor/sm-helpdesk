'use server';

import { bulkAddTag, bulkMove, type BulkResult, bulkSendToVerification, bulkSetOwner } from '@/modules/hdk/api/bulk';
import { isHdkError } from '@/modules/hdk/api/errors';
import { requireStaffActor } from '@/modules/hdu/api';

// Действие панели массовых действий (веха K2, задача 8; KB-55; решение 0215). Права по каждой статье, Zod (до 200
// номеров), журнал по статье и итог kb.bulk_action проверяет и пишет модуль hdk (api/bulk.ts); действие собирает
// выбранные номера и поля действия и возвращает итог панели без перехода: выбор в списке не теряется.

export type BulkState = { status: 'idle' } | ({ status: 'done' } & BulkResult) | { status: 'error'; code: 'invalid_input' | 'not_found' | 'forbidden' };

const text = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

export async function bulkAction(_prev: BulkState, form: FormData): Promise<BulkState> {
  const staff = await requireStaffActor();
  const numbers = form.getAll('numbers').map(String);
  const action = text(form, 'action');
  try {
    let result: BulkResult;
    if (action === 'move') {
      const section = text(form, 'sectionId');
      result = await bulkMove(staff, { numbers, spaceCode: text(form, 'spaceCode'), sectionId: section === '' ? null : section });
    } else if (action === 'owner') result = await bulkSetOwner(staff, { numbers, ownerId: text(form, 'ownerId') });
    else if (action === 'tag') result = await bulkAddTag(staff, { numbers, tagId: text(form, 'tagId') });
    else if (action === 'verify') result = await bulkSendToVerification(staff, { numbers });
    else return { status: 'error', code: 'invalid_input' };
    return { status: 'done', ...result };
  } catch (error) {
    if (!isHdkError(error)) throw error;
    return { status: 'error', code: error.code === 'not_found' || error.code === 'forbidden' ? error.code : 'invalid_input' };
  }
}
