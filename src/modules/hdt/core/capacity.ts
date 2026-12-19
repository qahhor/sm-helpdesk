import 'server-only';
import { sql, type SQL } from 'drizzle-orm';
import type { Tx } from '@/db/client';

// Назначение по правилу и живой чат делят один предел. После блокировки следующий запрос видит
// изменения предыдущей транзакции. Назначение сотрудником вручную остаётся явным решением.
export async function lockDistribution(tx: Tx) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hdt.distribution'))`);
}

export function roomForSource(user: SQL, source: string): SQL {
  return sql`not exists (select 1 from hdt_channel_limits lim
    where lim.user_id = ${user} and lim.source = ${source}
    and lim.capacity <= (select count(*) from hdt_tickets t where t.assignee_id = lim.user_id
      and t.source = lim.source and t.status not in ('resolved','closed')))`;
}
