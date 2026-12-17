import 'server-only';
import { sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';

// Сигнал потока обращения (ТЗ 19.9; веха C0, решение 18) о готовности того, что ждёт страница сотрудника: сводки,
// перевода сообщения (HDA2, часть Д, М3; решение 0568). Без содержимого: вид e (изменилось), обращение и область s
// (только сотрудники). Уходит при фиксации транзакции; страница по нему перечитывает свои данные.
export async function signalStaffTicketTx(tx: Tx, ticketId: string): Promise<void> {
  await tx.execute(sql`select pg_notify('hub_tickets', 'e:' || ${ticketId}::uuid::text || ':s')`);
}
