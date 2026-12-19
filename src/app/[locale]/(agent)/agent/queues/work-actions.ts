'use server';

import { workTickets } from '@/modules/hdt/api/history';
import { requireStaffActor } from '@/modules/hdu/api';

export async function workAction(numbers: number[]) {
  return workTickets(await requireStaffActor(), numbers);
}
