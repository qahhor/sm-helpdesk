import 'server-only';
import { and, desc, inArray, ne } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { devTasks } from '../schema';

export async function releaseTaskSourcesTx(tx: Tx, ids?: string[]) {
  if (ids && !ids.length) return [];
  return tx.select({ taskId: devTasks.devTaskId, ref: devTasks.externalId, title: devTasks.title })
    .from(devTasks).where(and(ne(devTasks.status, 'cancelled'), ids ? inArray(devTasks.devTaskId, ids) : undefined))
    .orderBy(desc(devTasks.modifiedOn), desc(devTasks.devTaskId)).limit(100);
}
