'use server';

import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { editShift } from '@/modules/hdt/api/shift';
import { isHdtError } from '@/modules/hdt/api';
import { requireStaffActor } from '@/modules/hdu/api';

export async function shiftAction(form: FormData) {
  const staff = await requireStaffActor();
  const path = '/' + await getLocale() + '/agent/queues/shift';
  const kind = form.get('kind');
  let selected: string | null;
  try {
    selected = await editShift(staff, kind === 'limit'
      ? { kind, userId: form.get('userId'), source: form.get('source'), capacity: form.get('clear') === 'yes' ? 0 : Number(form.get('capacity') || 'invalid') }
      : kind === 'remove' ? { kind, id: form.get('id') } : { kind, name: form.get('name'), terms: form.get('terms') });
  } catch (error) {
    if (!isHdtError(error)) throw error;
    redirect(path + '?error=1');
  }
  redirect(path + '?saved=1' + (selected ? '&topic=' + selected : '') + (kind === 'limit' ? '#limits' : ''));
}
