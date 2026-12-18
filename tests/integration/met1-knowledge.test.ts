import { expect, test } from 'vitest';
import { getEnv } from '@/env';
import { knowledgeImpact } from '@/modules/hdt/api/knowledge-impact';
import { decideRepeat } from '@/modules/hdt/api/repeats';
import { seedEverything } from './isolation/seed-everything';
import { staffCtx } from './helpers/auth';
import { readerStaff, article } from './helpers/kb-reader';
import { pools } from './helpers/db';

test('MET1. От открытия и публичного ответа к подтверждённому повтору, без поздних ссылок и служебного текста',async()=>{
  const f=await seedEverything();
  const ctx=staffCtx(f.adminStaff);
  const id=f.tickets.aOrg.ticketId;
  const org=f.orgA.orgId;
  const user=f.aUser.userId;
  const now=new Date('2026-11-23T12:00Z');
  const input={period:'custom',from:'2026-11-01',to:'2026-11-04'};
  await article(await readerStaff(),{space:'clients',audience:'clients',title:'Другая статья'});
  const db=await pools.root.connect();
  const [a,b]=(await db.query("select article_id,article_number from hdk_published where audience<>'internal' order by article_number limit 2")).rows;
  const url=getEnv().HUB_URL;
  let next='';
  try{
    await db.query('begin');
    await db.query('set local session_replication_role = replica');
    await db.query("update hdt_tickets set locale='uz',created_on='2026-11-01' where ticket_id=$1",[id]);
    await db.query(`insert into hdt_ticket_events(ticket_id,org_id,kind,actor_type,payload,created_on)
      values ($1,$2,'status','staff','{"to":"resolved","resolution":"solved"}','2026-11-02 12:00Z')`,[id,org]);
    next=(await db.query(`insert into hdt_tickets(org_id,author_id,type,impact,priority,title,description,locale,source,created_on)
      values ($1,$2,'question','minor','p3','private-title','private-body','ru','portal','2026-11-03 01:00Z') returning ticket_id`,[org,user])).rows[0].ticket_id;
    await db.query(`insert into hdk_deflection_events(org_id,user_id,session_id,query_hash,ticket_id,outcome,shown_article_ids,opened_article_ids,created_on)
      values ($1,$2,uuidv7(),repeat('f',64),$3,'ticket_created',array[$4,$5]::uuid[],array[$4]::uuid[],'2026-10-31')`,[org,user,id,a.article_id,b.article_id]);
    await db.query(`insert into hdt_ticket_messages(org_id,ticket_id,author_id,author_type,body,is_internal,created_on)
      values ($1,$2,$3,'staff',$4,false,'2026-11-02 11:00Z'),($1,$2,$3,'staff',$5,true,'2026-11-02 11:30Z'),
        ($1,$2,$3,'staff',$5,false,'2026-11-02 13:00Z')`,
      [org,id,f.adminStaff.userId,'private-body '+url+'/ru/help/a/'+a.article_number,url+'/uz/help/a/'+b.article_number]);
    await db.query('commit');
  }finally{await db.query('rollback');db.release();}
  await expect(knowledgeImpact(staffCtx(f.l1),input,now)).rejects.toMatchObject({code:'forbidden'});
  const before=await knowledgeImpact(ctx,input,now);
  expect(before?.linked).toMatchObject({eligible:1,awaiting:1,repeated:0});
  expect(before?.articles).toHaveLength(1);
  expect(before?.translationGaps[0]).toMatchObject({number:Number(a.article_number),language:'uz',state:'noCopy'});
  expect((await knowledgeImpact(ctx,{...input,language:'ru'},now))?.all.eligible).toBe(0);
  await decideRepeat(ctx,{ticket:id,next,verdict:'same'},now);
  const r=await knowledgeImpact(ctx,{...input,article:String(a.article_number)},now);
  expect(r?.articles[0]).toMatchObject({number:Number(a.article_number),stats:{eligible:1,repeated:1}});
  expect(r?.detail?.items[0]?.channels.sort()).toEqual(['opened','staff']);
  expect(r?.detail?.items[0]?.following).toHaveLength(1);
  expect(r?.detail?.comparison).toMatchObject({matched:0,points:null});
  expect((await knowledgeImpact(ctx,{...input,channel:'tez'},now))?.articles).toHaveLength(0);
  const opened=await knowledgeImpact(ctx,{...input,channel:'opened'},now);
  expect(opened?.articles[0]?.stats.repeated).toBe(1);
  expect(JSON.stringify(r)).not.toMatch(/private-body|private-title|\/help\/a\//);
  expect((await knowledgeImpact(ctx,{...input,article:b.article_number},now))?.detail).toBeNull();
  expect((await knowledgeImpact(ctx,input,new Date('2026-11-06')))?.all.fresh).toBe(1);
  expect((await knowledgeImpact(ctx,input,new Date('2027-03-01')))?.all.available).toBe(false);
  const backdated=await pools.root.connect();
  try{
    await backdated.query('begin');
    await backdated.query('set local session_replication_role = replica');
    await backdated.query(`insert into hdt_ticket_messages(org_id,ticket_id,author_type,body,ai_payload,created_on)
      values ($1,$2,'ai','MET1',$3,'2026-11-02 11:12Z')`,
      [org,id,{kind:'answer',articleId:b.article_id,articleNumber:Number(b.article_number),locale:'ru'}]);
    await backdated.query('commit');
  }finally{await backdated.query('rollback');backdated.release();}
  const ai=await knowledgeImpact(ctx,{...input,channel:'tez',article:b.article_number},now);
  expect(ai?.articles).toHaveLength(1);
  expect(ai?.detail?.items[0]?.channels).toEqual(['tez']);
  expect(ai?.linked.eligible).toBe(1);
});
