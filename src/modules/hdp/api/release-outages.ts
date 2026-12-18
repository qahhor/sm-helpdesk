import 'server-only';
import { sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';

// Только зарегистрированные интервалы общих сбоев и сбоев выбранных модулей.
// В отчёт не уходит текст проблемы или список затронутых серверов.
export async function releaseOutages(tx:Tx,day:string,zone:string,modules:string[]) {
  return (await tx.execute<{number:string;before:boolean;after:boolean}>(sql`
    with windows as (
      select start_day,least(end_day,(now() at time zone ${zone})::date) finish,earlier
      from (values (${day}::date-7,${day}::date,true),(${day}::date+1,${day}::date+8,false)) w(start_day,end_day,earlier)
    )
    select p.number,bool_or(earlier) as before,bool_or(not earlier) as after
    from hdp_problems p join windows w on w.finish>w.start_day
      and p.started_on<(w.finish::timestamp at time zone ${zone})
      and (p.restored_on is null or p.restored_on>(w.start_day::timestamp at time zone ${zone}))
    where p.kind='outage' and (p.module_id is null or p.module_id=any(${sql.param(modules)}::uuid[]))
    group by p.number order by p.number desc`)).rows;
}
