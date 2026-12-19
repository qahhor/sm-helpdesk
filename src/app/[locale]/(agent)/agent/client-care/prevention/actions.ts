'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { getLocale } from 'next-intl/server';
import { setPrevention } from '@/modules/hdt/api/care-prevention';
import { isHdtError } from '@/modules/hdt/api/client-care';
import { requireStaffActor } from '@/modules/hdu/api';

export async function saveRules(form: FormData) {
  const ctx = await requireStaffActor();
  const landing = '/' + await getLocale() + '/agent/client-care/prevention';
  let result = 'saved';
  try {
    await setPrevention(ctx, { seats: form.get('seats') === 'on', logins: form.get('logins') === 'on',
      calendar: form.get('calendar') === 'on', historyFrom: form.get('historyFrom') || undefined });
  } catch (error) {
    if (!isHdtError(error)) throw error;
    result = error.code === 'stale_session' ? 'stale' : 'invalid';
  }
  revalidatePath(landing);
  redirect(landing + '?result=' + result);
}
