import { pools } from './db';

// Правая граница не входит в период. Берём следующую миллисекунду после последней
// записи базы, чтобы расхождение часов Node и PostgreSQL не меняло число обращений.
export async function afterLastTicket(orgId: string): Promise<Date> {
  const { rows: [period] } = await pools.root.query<{ end_at: Date | null }>(
    `select date_trunc('milliseconds', max(created_on)) + interval '1 millisecond' as end_at
       from hdt_tickets where org_id = $1`,
    [orgId],
  );
  if (!period?.end_at) throw new Error('У организации нет тестовых обращений');
  return period.end_at;
}
