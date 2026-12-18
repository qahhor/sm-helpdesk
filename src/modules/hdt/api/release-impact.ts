import 'server-only';
import { sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { readSlaConfig } from '@/modules/hdr/api';
import { endOfFifthDay } from '../sla';

export async function releaseDeadline(tx:Tx) {
  const {calendar}=await readSlaConfig(tx);
  return endOfFifthDay(new Date(),calendar);
}

export async function releaseImpact(tx:Tx,day:string,modules:string[]) {
  const {calendar}=await readSlaConfig(tx);
  const zone=calendar.timeZone;
  const result=await tx.execute<{before:boolean;total:number;affected:number;versions:number;problems:number;complete:boolean}>(sql`
    with facts as (
      select (created_on at time zone ${zone})::date<${day}::date as earlier,
        module_id=any(${sql.param(modules)}::uuid[]) affected, nullif(context->>'version','') is not null known,
        known_problem_id is not null problem
      from hdt_tickets where queue<>'sales' and merged_into_id is null
        and created_on >= ((${day}::date-7)::timestamp at time zone ${zone})
        and created_on < ((${day}::date+8)::timestamp at time zone ${zone})
        and (created_on at time zone ${zone})::date<>${day}::date)
    select l.flag as before,count(f.earlier)::int total,count(*) filter(where affected)::int affected,
      count(*) filter(where affected and known)::int versions,count(*) filter(where affected and problem)::int problems,
      (now() at time zone ${zone})::date>=${day}::date+8 complete
    from (values(true),(false)) l(flag) left join facts f on f.earlier=l.flag group by l.flag order by l.flag desc`);
  return result.rows;
}
