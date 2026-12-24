import 'server-only';
import { isNotNull, sql } from 'drizzle-orm';
import { withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdu/api';
import { HdtError } from '../error';
import { tickets } from '../schema';

/** Сколько обращений ссылается на каждый модуль продукта: экран справочника модулей (план HDR2, 0.1). */
export async function moduleTicketCounts(ctx: StaffContext): Promise<Map<string, number>> {
  if (ctx.actor.staffRole !== 'admin') throw new HdtError('forbidden');
  const rows = await withActor(ctx.actor, (tx) =>
    tx.select({ moduleId: tickets.moduleId, n: sql<number>`count(*)::int` }).from(tickets).where(isNotNull(tickets.moduleId)).groupBy(tickets.moduleId),
  );
  return new Map(rows.map((row) => [row.moduleId as string, row.n]));
}
