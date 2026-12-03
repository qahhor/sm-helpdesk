import 'server-only';
import { and, eq, isNotNull } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { ClientActor } from '@/db/with-actor';
import { tickets } from '../schema';

/** Модули обращений самого клиента в текущей организации. Используются для порядка пунктов релиза. */
export async function readerModuleIdsTx(tx: Tx, actor: ClientActor): Promise<string[]> {
  const rows = await tx.selectDistinct({ id: tickets.moduleId }).from(tickets)
    .where(and(eq(tickets.orgId, actor.orgId), eq(tickets.authorId, actor.userId), isNotNull(tickets.moduleId)));
  return rows.flatMap(({ id }) => id ? [id] : []);
}
