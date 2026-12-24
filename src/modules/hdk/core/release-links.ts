import 'server-only';
import { eq } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { devTicketRowsTx } from '@/modules/hdt/api/dev-tasks';
import { releaseTasksTx } from '@/modules/hdw/api/release-sources';
import { HdkError } from '../error';
import { releaseLinks } from '../release-schema';
import type { ReleaseDraftInput } from '../release-draft';

type Links = NonNullable<ReleaseDraftInput['links']>;

export async function releaseLinksTx(tx: Tx, releaseId: string): Promise<Links> {
  const rows = await tx.select().from(releaseLinks).where(eq(releaseLinks.releaseId, releaseId)).orderBy(releaseLinks.linkId);
  return { tasks: rows.flatMap(r => r.devTaskId ? [r.devTaskId] : []), tickets: rows.flatMap(r => r.ticketId ? [r.ticketId] : []) };
}

// Проверка и запись в транзакции черновика после блокировки ревизии. Политики проверяют доступ ещё раз.
export async function saveReleaseLinksTx(tx: Tx, releaseId: string, links: Links) {
  const tasks = await releaseTasksTx(tx, { ids: links.tasks });
  const tickets = await devTicketRowsTx(tx, { ids: links.tickets });
  if (tasks.length !== links.tasks.length || tickets.length !== links.tickets.length) throw new HdkError('invalid_input');
  const before = await releaseLinksTx(tx, releaseId);
  const rows = [...links.tasks.map(devTaskId => ({ releaseId, devTaskId, ticketId: null })),
    ...links.tickets.map(ticketId => ({ releaseId, ticketId, devTaskId: null }))];
  await tx.delete(releaseLinks).where(eq(releaseLinks.releaseId, releaseId));
  if (rows.length) await tx.insert(releaseLinks).values(rows);
  const delta = (a: string[], b: string[]) => a.filter(id => !b.includes(id)).length;
  return {
    tasksAdded: delta(links.tasks, before.tasks), tasksRemoved: delta(before.tasks, links.tasks),
    ticketsAdded: delta(links.tickets, before.tickets), ticketsRemoved: delta(before.tickets, links.tickets),
  };
}
