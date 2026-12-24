'use server';

import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import * as z from 'zod';
import { requireStaffActor } from '@/modules/hdu/api';
import { listRegulations } from '@/modules/hdk/api/regulations';
import { editScript, isHdrError, goals } from '@/modules/hdr/api/contact-scripts';

export async function saveScript(input: unknown) {
  const ctx = await requireStaffActor();
  const ref = z.object({ goal: z.enum(goals), kind: z.enum(['draft', 'publish', 'submit', 'revoke']) }).safeParse(input);
  if (!ref.success) return ['invalid'];
  if (!['care', 'admin'].includes(ctx.actor.staffRole)) return ['denied'];
  let id: string;
  try {
    const links = new Set((await listRegulations(ctx)).filter((r) => r.published).map((r) => r.number));
    id = await editScript(ctx, input, links);
  } catch (error) {
    if (!isHdrError(error)) throw error;
    if (error.code !== 'invalid_input') return ['denied'];
    return error.fields.length ? [...error.fields] : ['invalid'];
  }
  const query = new URLSearchParams({ view: 'library', saved: '1', goal: ref.data.goal, edition: id });
  if (ref.data.kind === 'draft' || ref.data.kind === 'submit') query.set('panel', 'practice');
  redirect('/' + (await getLocale()) + '/agent/contacts?' + query.toString());
}
