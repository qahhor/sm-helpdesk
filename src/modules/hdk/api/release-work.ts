import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { formatTicketRef, ticketSearchNumber } from '@/lib/ticket-ref';
import type { StaffContext } from '@/modules/hdc/api';
import { devTicketRowsTx } from '@/modules/hdt/api/dev-tasks';
import { releaseTasksTx, releaseTicketIdsTx } from '@/modules/hdw/api/release-sources';
import { HdkError } from '../error';
import { PRODUCT_VERSION_PATTERN } from '../pref';
import { canEditReleases } from './release-editor';

const lookup = z.union([
  z.strictObject({ q: z.string().trim().min(1).max(120) }),
  z.strictObject({ version: z.string().trim().regex(PRODUCT_VERSION_PATTERN) }),
  z.strictObject({ taskId: z.uuid() }),
  z.strictObject({ tasks: z.array(z.uuid()).max(100), tickets: z.array(z.uuid()).max(100) }),
]);

export async function findReleaseWork(ctx: StaffContext, input: unknown) {
  if (!canEditReleases(ctx)) throw new HdkError('forbidden');
  const parsed = lookup.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  const data = parsed.data;
  return withActor(ctx.actor, async tx => {
    const words = 'q' in data ? data.q.split(/\s+/u) : [];
    const number = 'q' in data && ticketSearchNumber(data.q, true);
    const tasks = 'taskId' in data ? [] : await releaseTasksTx(tx, 'tasks' in data ? { ids: data.tasks } : 'version' in data ? data : { words });
    const tickets = 'version' in data ? [] : await devTicketRowsTx(tx, 'tickets' in data ? { ids: data.tickets }
      : 'taskId' in data ? { ids: await releaseTicketIdsTx(tx, data.taskId) } : number ? { number } : { words });
    return { tasks, tickets: tickets.map(t => ({ id: t.id, ref: formatTicketRef(t.number), title: t.title, number: t.number, status: t.status })) };
  });
}

export type ReleaseWork = Awaited<ReturnType<typeof findReleaseWork>>;
