'use server';

import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import * as z from 'zod';
import { requireStaffActor } from '@/modules/hdu/api';
import { listRegulations } from '@/modules/hdk/api/regulations';
import { editScript, flowIssue, isHdrError, goals } from '@/modules/hdr/api/contact-scripts';

export async function saveScript(input: unknown) {
  const ctx = await requireStaffActor();
  const ref = z.object({ goal: z.enum(goals), kind: z.enum(['draft', 'publish', 'submit', 'revoke']) }).safeParse(input);
  if (!ref.success) return ['invalid'];
  if (!['care', 'admin'].includes(ctx.actor.staffRole)) return ['denied'];
  try {
    const links = new Set((await listRegulations(ctx)).filter((r) => r.published).map((r) => r.number));
    await editScript(ctx, input, links);
  } catch (error) {
    if (!isHdrError(error)) throw error;
    if (error.code !== 'invalid_input') return ['denied'];
    if (ref.data.kind === 'draft' && input && typeof input === 'object' && 'steps' in input) {
      const issue = flowIssue(input.steps);
      if (issue) return [issue.code, issue.key];
    }
    return error.fields.length ? [...error.fields] : ['invalid'];
  }
  redirect('/' + (await getLocale()) + '/agent/contacts?view=library&saved=1&goal=' + ref.data.goal);
}
