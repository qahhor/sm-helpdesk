import 'server-only';
import { asc, eq, inArray } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { tickets } from '../schema';

// Для очереди кандидатов. Только внутри транзакции сотрудника, по правам на обращения.
export async function sourceByNumberTx(tx: Tx, number: number) {
  const [row] = await tx.select({ id: tickets.ticketId }).from(tickets).where(eq(tickets.number, number)).limit(1);
  return row?.id;
}

export async function sourceTitlesTx(tx: Tx, ids: string[]) {
  if (!ids.length) return [];
  return tx.select({ number: tickets.number, title: tickets.title }).from(tickets)
    .where(inArray(tickets.ticketId, ids)).orderBy(asc(tickets.number));
}
