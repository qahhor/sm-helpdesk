import { expect, test } from 'vitest';
import { randomUUID } from 'node:crypto';
import { tezReport } from '@/modules/hdt/api/tez-impact';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

test('MET1. Точная связь с вызовом, первая реакция человека, контрольная группа и права',async()=>{
  const f=await seedTwoOrgs();
  const ctx=staffCtx(f.care);
  const input={period:'custom',from:'2026-11-03',to:'2026-11-03'};
  const now=new Date('2026-11-05T12:00Z');
  const [solved,passed,waiting,plain,ignored,merged,active]=Array.from({length:7},()=>randomUUID());
  const run=randomUUID(),other=randomUUID(),pending=randomUUID();
  const db=await pools.root.connect();
  try{
    await db.query('begin');
    await db.query('set local session_replication_role = replica');
    await db.query(`insert into hdt_tickets(ticket_id,org_id,author_id,type,impact,priority,title,description,locale,source,created_on,
      status,queue,ai_state,ai_handoff_reason,ai_handoff_on,resolved_on,resolution_type,csat_score,merged_into_id)
      select id,$1,$2,'question','minor','p3','private-title','secret','ru','portal','2026-11-03 06:00Z',
        case when n in (3,7) then 'new' else 'resolved' end,case when n=5 then 'sales' else 'l1' end,
        case when n=4 then 'none' when n in (2,3) then 'handed_off' when n=7 then 'active' else 'resolved_by_ai' end,
        case when n=2 then 'not_helped' when n=3 then 'p1' end,case when n in (2,3) then '2026-11-03 07:00Z'::timestamptz end,
        case when n not in (3,7) then '2026-11-03 10:00Z'::timestamptz end,case when n not in (3,7) then 'solved' end,
        case when n=1 then 5 end,case when n=6 then $4::uuid end
      from unnest($3::uuid[]) with ordinality t(id,n)`,[f.orgA.orgId,f.aUser.userId,[solved,passed,waiting,plain,ignored,merged,active],solved]);
    for(const [id,ticket,review] of [[run,solved,'solution_fixed'],[other,plain,'no_change'],[pending,passed,null]]){
      await db.query(`insert into hda_runs(org_id,ticket_id,run_id,purpose,model,outcome,decision,solution_id,flagged_by,
        flagged_on,flag_reason,flag_comment,review_result) values($1,$2,$3,'first_line','stub-model','ok','answer',uuidv7(),
        $4,now(),'wrong_solution','private-flag',$5)`,[f.orgA.orgId,ticket,id,f.care.userId,review]);
    }
    for(const [ticket,payload] of [[solved,{kind:'answer',runId:run}],[solved,{kind:'answer',runId:other}],
      [passed,{kind:'answer'}],[passed,{kind:'answer',runId:pending}],[waiting,{kind:'handoff'}],[active,{kind:'clarify'}]]){
      await db.query(`insert into hdt_ticket_messages(org_id,ticket_id,author_type,body,ai_payload,created_on)
        values($1,$2,'ai','private-body',$3,'2026-11-03 06:01Z')`,[f.orgA.orgId,ticket,payload]);
    }
    await db.query(`insert into hdt_ticket_messages(org_id,ticket_id,author_id,author_type,body,is_internal,created_on)
      select $1,id,$2,'staff','private-reply',internal,'2026-11-03 07:00Z'::timestamptz+minutes*interval '1 minute'
      from (values ($3::uuid,true,1),($3,false,-1),($3,false,20),($4::uuid,true,2),($5::uuid,false,10)) t(id,internal,minutes)`,
      [f.orgA.orgId,f.care.userId,passed,waiting,plain]);
    await db.query(`insert into hdt_ticket_events(org_id,ticket_id,kind,actor_type,is_internal,payload,created_on)
      values ($1,$2,'ai_feedback','client',true,'{"choice":"helped"}','2026-11-03 06:04Z'),
      ($1,$2,'status','client',false,'{"from":"resolved","to":"in_progress"}','2026-11-03 06:12Z')`,[f.orgA.orgId,passed]);
    await db.query('commit');
  } finally {await db.query('rollback');db.release();}
  await expect(tezReport(staffCtx(f.l1),input,now)).rejects.toMatchObject({code:'forbidden'});
  await expect(tezReport(ctx,{...input,reason:'bad'},now)).rejects.toMatchObject({code:'invalid_input'});
  const r=await tezReport(ctx,{...input,focus:'waiting'},now);
  expect(r?.support).toMatchObject({count:5,replies:3});
  expect(r?.stats).toMatchObject({handled:4,solved:1,passed:2,active:1,wait:20,waiting:1,after:1,reopened:1,
    answers:4,linked:2,flagged:2,unreviewed:1,reviewed:1,clarified:1,comparison:{controls:1,observed:2,matched:2,expected:2}});
  expect(r?.list?.total).toBe(1);
  const paired=await tezReport(ctx,{...input,focus:'matched'},now);
  expect(paired?.list?.items).toHaveLength(2);
  expect(paired?.list?.items).toContainEqual(expect.objectContaining({peers:1,average:1,helped:true,reopened:true}));
  expect(JSON.stringify(r)).not.toMatch(/private-|secret|stub-model/);
  expect((await tezReport(ctx,{...input,reason:'not_helped'},now))?.list?.items[0]).toMatchObject({wait:20,after:1});
  expect((await tezReport(ctx,{...input,language:'uz'},now))?.stats.handled).toBe(0);
});
