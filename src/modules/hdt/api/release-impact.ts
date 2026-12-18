import 'server-only';
import { sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { readSlaConfig } from '@/modules/hdr/api';
import { releaseOutages } from '@/modules/hdp/api/release-outages';
import { impactDelta } from '../release-trend';
import { endOfFifthDay } from '../sla';

export async function releaseDeadline(tx:Tx) {
  const {calendar}=await readSlaConfig(tx);
  return endOfFifthDay(new Date(),calendar);
}

type Side='before'|'after';
type Window={
  before:boolean;total:number;affected:number;versions:number;matched:number;problems:number;
  signed:number;signatures:number;novel:number;complete:boolean;elapsed:number;today:string;
  days:{day:string;value:number|null}[];counts:Record<string,number>;
};
type Filter={window?:Side;module?:string;page:number};
type Ticket={number:string;day:string;module:string;matched:boolean;known:boolean;problem:boolean};

// День выхода целиком пропускаем. Текущий день не завершён и не даёт ни фактов, ни нулевого столбца.
export async function releaseImpact(tx:Tx,day:string,modules:string[],version:string,filter:Filter){
  const {calendar}=await readSlaConfig(tx);
  const zone=calendar.timeZone;
  const facts=sql`
    with dates as (select ${day}::date launched,(now() at time zone ${zone})::date today),
    facts as (
      select (t.created_on at time zone ${zone})::date observed,t.number,t.module_id,
        t.module_id=any(${sql.param(modules)}::uuid[]) affected,
        nullif(btrim(t.error_signature),'') signature,t.known_problem_id is not null problem,
        case when jsonb_typeof(t.context->'version')='string' then nullif(btrim(t.context->>'version'),'') end reported
      from hdt_tickets t cross join dates d
      where t.queue<>'sales' and t.merged_into_id is null
        and t.created_on>=((d.launched-7)::timestamp at time zone ${zone})
        and t.created_on<(least(d.today,d.launched+8)::timestamp at time zone ${zone})
        and (t.created_on at time zone ${zone})::date<>d.launched
    )`;
  const rows=(await tx.execute<Window>(sql`${facts},
    windows as (
      select n<0 earlier,d.launched+n first,d.today from dates d cross join (values(-7),(1)) w(n)
    ), daily as (
      select observed,count(*) filter(where affected)::int amount from facts group by observed
    ), grouped as (
      select w.earlier,f.module_id,count(*) amount from windows w
        join facts f on f.observed between w.first and w.first+6 and f.affected group by w.earlier,f.module_id
    ), baseline as (
      select distinct signature from facts,dates where affected and signature is not null and observed<launched
    )
    select w.earlier as before,w.today::text today,w.today>=w.first+7 complete,
      least(7,greatest(0,w.today-w.first))::int elapsed,
      count(f.number)::int total,count(*) filter(where f.affected)::int affected,
      count(*) filter(where f.affected and f.reported is not null)::int versions,
      count(*) filter(where f.affected and f.reported=${version})::int matched,
      count(*) filter(where f.affected and f.problem)::int problems,
      count(f.signature) filter(where f.affected)::int signed,
      count(distinct f.signature) filter(where f.affected)::int signatures,
      count(distinct f.signature) filter(where f.affected and b.signature is null)::int novel,
      coalesce((select jsonb_object_agg(g.module_id,g.amount) from grouped g where g.earlier=w.earlier),'{}') counts,
      (select jsonb_agg(jsonb_build_object('day',(w.first+i)::text,'value',
          case when w.first+i<w.today then coalesce(x.amount,0) end) order by i)
        from generate_series(0,6) i left join daily x on x.observed=w.first+i) days
    from windows w left join facts f on f.observed between w.first and w.first+6
      left join baseline b on b.signature=f.signature
    group by w.earlier,w.today,w.first order by w.earlier desc`)).rows;
  const [before,after]=[rows[0]!,rows[1]!];
  const outages=await releaseOutages(tx,day,zone,modules);
  const delta=impactDelta(before,after);
  const selected=filter.window==='before'?before:after;
  const total=filter.module?(selected.counts[filter.module]??0):selected.affected;
  const page=Math.min(filter.page,Math.max(1,Math.ceil(total/12)));
  const tickets=filter.window?(await tx.execute<Ticket>(sql`${facts}
    select number,observed::text as day,module_id as module,coalesce(reported=${version},false) matched,
      reported is not null known,problem from facts,dates
    where affected and (observed<launched)=${filter.window==='before'}
      ${filter.module?sql`and module_id=${filter.module}`:sql``}
    order by observed desc,number desc limit 12 offset ${(page-1)*12}`)).rows:[];
  return {rows,zone,delta,outages,list:filter.window?{window:filter.window,module:filter.module,total,page,tickets}:null};
}
