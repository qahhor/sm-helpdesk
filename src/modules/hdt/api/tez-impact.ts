import 'server-only';
import { sql } from 'drizzle-orm';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { AI_FLAG_REASONS } from '@/modules/hda/api/constants';
import { firstLineAnswerReviews } from '@/modules/hda/api/metrics';
import type { StaffContext } from '@/modules/hdc/api';
import { listModuleOptions } from '@/modules/hdr/api';
import { HdtError } from '../error';
import { parseInput } from '../input';
import { AI_HANDOFF_REASONS, TICKET_SOURCES } from '../pref';
import { matchesTez, summarizeTez, tezFocus, type TezTicket } from '../tez-impact';
import { canSeeBreakdown, METRICS_ROW_CAP, periodInput, resolvePeriod, withoutProblemsOf } from './metrics/shared';

const language=z.enum(['ru','uz','en']);
const filters=periodInput.extend({
  locale:language.default('ru'), language:language.optional(), channel:z.enum(TICKET_SOURCES).optional(),
  module:z.union([z.uuid(),z.literal('none')]).optional(), focus:z.enum(tezFocus).optional(),
  reason:z.enum([...AI_HANDOFF_REASONS,'other']).optional(),
  flag:z.enum(AI_FLAG_REASONS).optional(),
  page:z.coerce.number().int().min(1).max(100000).default(1),
});

type Row=TezTicket & { volume:number; replies:number };
const success=sql`t.status in ('resolved','closed') and t.resolution_type in
  ('solved','workaround','fixed_in_version','by_design','not_reproducible')`;

// Все срезы используют одно основание по созданию обращения, включая ответы после конца периода.
// Сначала сворачиваем сообщения сотрудника, потом считаем группы, чтобы не размножить строки.
export async function tezReport(ctx:StaffContext,input:unknown,now=new Date()){
  if(!canSeeBreakdown(ctx))throw new HdtError('forbidden');
  const args=parseInput(filters,input);
  if([args.focus,args.reason,args.flag].filter(Boolean).length>1)throw new HdtError('invalid_input');
  const { period }=await resolvePeriod(ctx,args,now);
  const at=sql`${now.toISOString()}::timestamptz`;
  const {rows}=await withActor(ctx.actor,tx=>tx.execute<Row>(sql`
    with scope as materialized (
      select t.ticket_id,t.org_id,t.number,t.module_id,t.locale,t.source,t.type,t.priority,t.created_on,
        t.ai_state,t.ai_handoff_on,t.ai_handoff_reason,t.csat_score,t.status,${success} settled
      from hdt_tickets t
      where t.created_on>=${period.from.toISOString()}::timestamptz and t.created_on<${period.to.toISOString()}::timestamptz
        and t.queue<>'sales' and t.merged_into_id is null
        ${withoutProblemsOf(args)?sql`and t.known_problem_id is null`:sql``}
        ${args.language?sql`and t.locale=${args.language}`:sql``}
        ${args.channel?sql`and t.source=${args.channel}`:sql``}
        ${args.module==='none'?sql`and t.module_id is null`:args.module?sql`and t.module_id=${args.module}::uuid`:sql``}
    ), staff as (
      select m.ticket_id,count(*)::int human,
        count(*) filter(where m.created_on>=s.ai_handoff_on)::int after,
        min(m.created_on) filter(where m.created_on>=s.ai_handoff_on) replied
      from scope s join hdt_ticket_messages m using(ticket_id)
      where m.author_type='staff' and not m.is_internal and not m.is_auto and m.author_id is not null
      group by m.ticket_id
    ), traffic as materialized (
      select s.*,coalesce(human,0) human,coalesce(after,0) after,replied,
        dense_rank() over (order by s.module_id,s.locale,s.source,s.type,s.priority)::int as "peerGroup",
        count(*) filter(where s.ai_state='none' and s.settled) over peers::int as peers,
        coalesce(sum(human) filter(where s.ai_state='none' and s.settled) over peers,0)::int as "peerReplies"
      from scope s left join staff using(ticket_id)
      window peers as (partition by s.module_id,s.locale,s.source,s.type,s.priority)
    ), totals as (
      select count(*)::int volume,coalesce(sum(human),0)::int replies from traffic
    ), selected as materialized (
      select * from traffic where ai_state<>'none' order by created_on desc,ticket_id limit ${METRICS_ROW_CAP+1}
    ), messages as (
      select m.ticket_id,bool_or(m.ai_payload->>'kind'='clarify') clarified,
        jsonb_agg(jsonb_build_object('linked',v.run_id is not null,'flagged',coalesce(v.flagged,false),
          'reason',case when v.flagged then v.flag_reason end,'result',v.review_result)
          order by m.created_on,m.message_id) filter(where m.ai_payload->>'kind'='answer') answers
      from selected s join hdt_ticket_messages m using(ticket_id)
      left join (${firstLineAnswerReviews}) v on v.ticket_id=m.ticket_id and v.org_id=s.org_id
        and v.run_id=case when m.ai_payload->>'runId' ~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
          then (m.ai_payload->>'runId')::uuid end
      where m.author_type='ai' and not m.is_internal and m.ai_payload->>'kind' in ('answer','clarify')
      group by m.ticket_id
    ), events as (
      select e.ticket_id,array_agg(distinct e.payload->>'choice') filter(where e.kind='ai_feedback') feedback,
        min(e.created_on) filter(where e.kind='ai_feedback' and e.payload->>'choice'='helped') helped,
        max(e.created_on) filter(where e.kind='status' and e.payload->>'from' in ('resolved','closed')
          and e.payload->>'to'='in_progress') reopened
      from selected s join hdt_ticket_events e using(ticket_id)
      where e.kind in ('ai_feedback','status') group by e.ticket_id
    )
    select volume,replies,s.number::text,s.module_id as module,s.locale as language,s.source,s.ai_state as state,
      s.ai_handoff_reason as reason,s.settled,s.csat_score score,s.peers,s."peerReplies",s."peerGroup",s.human,s.after,
      case when s.ai_state='handed_off' and s.ai_handoff_reason is distinct from 'staff_replied'
        then extract(epoch from s.replied-s.ai_handoff_on)::float/60 end as wait,
      case when s.ai_state='handed_off' and s.ai_handoff_reason is distinct from 'staff_replied' and s.replied is null
        and s.status not in ('resolved','closed') and s.ai_handoff_on<=${at}
        then extract(epoch from ${at}-s.ai_handoff_on)::float/60 end waiting,
      coalesce(m.answers,'[]') answers,coalesce(m.clarified,false) clarified,coalesce(e.feedback,'{}') feedback,
      coalesce(e.reopened>e.helped,false) reopened
    from totals left join selected s on true left join messages m on m.ticket_id=s.ticket_id
    left join events e on e.ticket_id=s.ticket_id order by s.created_on desc,s.ticket_id`));
  if(rows.length>METRICS_ROW_CAP)return null;
  const support={count:rows[0]!.volume,replies:rows[0]!.replies};
  const values=rows.filter(r=>r.number);
  const stats=summarizeTez(values);
  const cases=values.filter(r=>args.focus?matchesTez(r,args.focus):
    args.reason?r.state==='handed_off'&&(r.reason??'other')===args.reason:
    args.flag?r.answers.some(a=>a.flagged&&a.reason===args.flag):false);
  if(args.focus==='waiting')cases.sort((a,b)=>b.waiting!-a.waiting!);
  const pages=Math.ceil(cases.length/10);
  const page=Math.min(args.page,pages||1);
  const list=args.focus||args.reason||args.flag?{page,pages,total:cases.length,
    items:cases.slice((page-1)*10,page*10).map(r=>({
      number:r.number,module:r.module,language:r.language,source:r.source,state:r.state,reason:r.reason,
      human:r.human,after:r.after,wait:r.wait,waiting:r.waiting,score:r.state==='resolved_by_ai'?r.score:null,
      peers:r.peers,average:r.peers?r.peerReplies/r.peers:null,
      helped:matchesTez(r,'helped'),notHelped:matchesTez(r,'notHelped'),requested:matchesTez(r,'requested'),
      answers:r.answers,clarified:r.clarified,reopened:r.reopened,
    }))}:null;
  const keep=[...new Set(values.map(r=>r.module))];
  if(args.module&&args.module!=='none')keep.push(args.module);
  const modules=await listModuleOptions(ctx.actor,args.locale,keep);
  return {support,stats,list,args,modules,sources:TICKET_SOURCES};
}
