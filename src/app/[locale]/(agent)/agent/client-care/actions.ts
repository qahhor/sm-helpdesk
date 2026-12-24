'use server';

import { savedList } from './desk';
import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { changeCare, configureCare, isHdtError, openCare } from '@/modules/hdt/api/client-care';
import { requireStaffActor } from '@/modules/hdu/api';

export async function saveCare(form: FormData) {
  const ctx = await requireStaffActor();
  const base = `/${await getLocale()}/agent/client-care`;
  const kind = form.get('kind');
  let target = base;
  try {
    if (kind === 'settings') {
      await configureCare(ctx, { enabled: form.has('enabled'), ownerId: form.get('ownerId') || null });
    } else {
      const data: Record<string, unknown> = { commandId: form.get('commandId') };
      for (const field of ['channel', 'note', 'reason', 'ownerId', 'outcome']) {
        if (form.has(field)) data[field] = form.get(field);
      }
      if (form.get('ticketNumber')) data.ticketNumber = Number(form.get('ticketNumber'));
      if (kind === 'exception' && data.outcome === 'lost') data.contractChecked = form.has('contractChecked');
      if (form.has('nextOn')) {
        // datetime-local без пояса. Рабочее место сотрудников использует время Ташкента.
        const local = String(form.get('nextOn'));
        if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(local)) return 'invalid';
        data.nextOn = local + ':00+05:00';
      }
      const item =
        kind === 'open'
          ? await openCare(ctx, { ...data, orgId: form.get('orgId') })
          : await changeCare(ctx, { ...data, caseId: form.get('caseId'), version: Number(form.get('version')), kind });
      target += `/${item.caseId}`;
    }
  } catch (error) {
    if (!isHdtError(error)) throw error;
    switch (error.code) {
      case 'stale_session':
        return 'stale';
      case 'changed':
      case 'already_taken':
        return 'changed';
      case 'invalid_input':
        return 'invalid';
      default:
        return 'denied';
    }
  }
  const list = savedList(form.get('list'));
  redirect(target + '?' + new URLSearchParams({ saved: '1', ...(list && kind !== 'settings' ? { list } : {}) }));
}
