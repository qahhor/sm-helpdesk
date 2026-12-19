'use server';

import { getDates } from '@/i18n/dates';
import { isHdtError } from '@/modules/hdt/api';
import { changeTeam, readTeam, splitChoices, splitMessage } from '@/modules/hdt/api/team';
import { requireStaffActor } from '@/modules/hdu/api';

export async function teamList(number: number) {
  const staff = await requireStaffActor();
  const [rows, dates] = await Promise.all([readTeam(staff, number), getDates()]);
  return rows.map(({ at, ...row }) => ({ ...row, when: dates.dateTime(at) }));
}

export async function teamMessages(number: number) {
  const staff = await requireStaffActor();
  const [rows, dates] = await Promise.all([splitChoices(staff, number), getDates()]);
  return rows.map(({ date, ...row }) => ({ ...row, when: dates.dateTime(date) }));
}

export async function teamUpdate(number: number, data:
  | { kind: 'toggle'; id: string; done: boolean }
  | { kind: 'remove'; id: string }
  | { kind: 'draft' | 'step'; body: string }
  | { kind: 'link'; target: string }
  | { kind: 'split'; message: string; title: string }) {
  const staff = await requireStaffActor();
  try {
    if (data.kind === 'split') return { created: (await splitMessage(staff, { number, message: data.message, title: data.title })).number };
    await changeTeam(staff, { ...data, number });
    return { created: null };
  } catch (error) {
    return { error: isHdtError(error) && error.code === 'changed' ? 'changed' as const : 'error' as const };
  }
}
