import 'server-only';
import { KB_LEVELS } from '../pref';
import { moduleCodesTx } from '@/modules/hdr/api';
import { sql } from 'drizzle-orm';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import { withActor } from '@/db/with-actor';
import { type StaffContext, writeAudit } from '@/modules/hdc/api';
import { releaseDeadline, releaseImpact } from '@/modules/hdt/api/release-impact';
import { HdkError, parseOrThrow } from '../error';
import { canEditReleases } from './release-editor';
import { publicationHash } from '../core/review-hash';

export const reasons = ['pending','required','noSteps','editorial'] as const;
type Scope = {id:string; reason:typeof reasons[number]; ready:boolean; position:number};
type Check = {id:string;number:string;locale:string;due:Date;verdict:string;writable:boolean;late:boolean;done:boolean;dueNow:boolean;version:string|null;owner:string|null};

const draft = async(tx:Tx, id:string, revision:number) => (await tx.execute<Scope>(sql`
  select i.item_id id,i.position,coalesce(prev.item->>'reason','pending') reason,
    exists(select from hdk_articles a where a.article_id=i.article_id and a.status='active' and app.kb_level(a.space_id)>=${KB_LEVELS.author}
      and a.needs_review_reason is null and (a.verified_until is null or a.verified_until >= (now() at time zone 'Asia/Tashkent')::date)
      and not exists(select from unnest(array['ru','uz','en']) l(locale)
        where (l.locale='ru' or l.locale=a.original_locale or r.audience='public' or (r.audience='clients' and l.locale='uz')
          or coalesce((select settings->'languages' ? l.locale from hdk_review_scopes where space_id=a.space_id order by created_on desc,scope_id desc limit 1),false))
        and not exists (select from hdk_published p where p.article_id=a.article_id and p.locale=l.locale
          and (p.audience=r.audience or p.audience='public' or r.audience='internal') and not p.is_machine and not p.is_outdated
          and (select v.verdict from hdk_material_reviews v where v.version_id=p.version_id and v.fingerprint=${publicationHash}
            order by v.created_on desc,v.review_id desc limit 1)='passed'))) ready
  from hdk_release_items i join hdk_releases r using(release_id)
  left join lateral (select item from hdk_release_scopes s, jsonb_array_elements(s.items) item
    where s.release_id=i.release_id and s.revision=${revision} and not s.published and item->>'id'=i.item_id::text
    order by s.created_on desc,s.scope_id desc limit 1) prev on true
  where i.release_id=${id} order by i.position`)).rows;

export async function classifyRelease(ctx:StaffContext,input:unknown){
  if(!canEditReleases(ctx)) throw new HdkError('forbidden');
  const a=parseOrThrow(z.strictObject({id:z.uuid(),item:z.uuid(),reason:z.enum(reasons),revision:z.coerce.number().int()}),input);
  await withActor(ctx.actor,async tx=>{
    const result=await tx.execute(sql`insert into hdk_release_scopes(release_id,revision,published,items,reviewer_id)
      select release_id,revision,false,${JSON.stringify([{id:a.item,reason:a.reason}])}::jsonb,app.user_uuid()
      from hdk_releases r where release_id=${a.id} and status='draft' and revision=${a.revision}
        and exists(select 1 from hdk_release_items i where i.item_id=${a.item} and i.release_id=r.release_id) for update`);
    if(!result.rowCount) throw new HdkError('conflict');
    await writeAudit(tx,{action:'qa.release',objectType:'kb_release',objectId:a.id,diff:{reason:a.reason,item:a.item}});
  });
}

// В той же транзакции, до фоновой обработки. Состояние проверки статьи не исключает её из следующего выпуска.
export async function snapshotRelease(tx:Tx,id:string,revision:number) {
  const items=await draft(tx,id,revision-1);
  await tx.execute(sql`insert into hdk_release_scopes(release_id,revision,published,items,reviewer_id)
    values(${id},${revision},true,${JSON.stringify(items)}::jsonb,app.user_uuid())`);
  const due=await releaseDeadline(tx);
  const modules=await tx.execute<{module_id:string}>(sql`select unnest(module_ids) module_id from hdk_releases where release_id=${id}
    union select module_id from hdk_release_items where release_id=${id} and module_id is not null`);
  const codes=[...(await moduleCodesTx(tx,modules.rows.map(m=>m.module_id))).values()];
  await tx.execute(sql`insert into hdk_release_checks(release_id,revision,article_id,locale,initial_id,due_on,owner_id,verdict)
    select r.release_id,r.revision,a.article_id,l.locale,p.version_id,${due?.toISOString()??'infinity'}::timestamptz,a.owner_id,'pending'
    from hdk_releases r cross join hdk_articles a cross join unnest(array['ru','uz','en']) l(locale)
    left join hdk_published p on p.article_id=a.article_id and p.locale=l.locale
    where r.release_id=${id} and a.status='active' and app.kb_level(a.space_id)>=${KB_LEVELS.author}
      and (l.locale='ru' or l.locale=a.original_locale or a.audience='public' or (a.audience='clients' and l.locale='uz')
        or coalesce((select settings->'languages' ? l.locale from hdk_review_scopes where space_id=a.space_id order by created_on desc,scope_id desc limit 1),false))
      and (a.module_id=any(r.module_ids) or exists (select from hdk_context_links l
        where l.article_id=a.article_id and l.module_code=any(${sql.param(codes)}::text[]))
        or exists(select 1 from hdk_release_items i where i.release_id=r.release_id
        and (i.article_id=a.article_id or i.module_id=a.module_id)))
    on conflict do nothing`);
}

export async function releaseEvidence(ctx:StaffContext,input:unknown) {
  if(!canEditReleases(ctx)) throw new HdkError('forbidden');
  const {id}=parseOrThrow(z.strictObject({id:z.uuid()}),input);
  return withActor(ctx.actor,async tx=>{
    const r=(await tx.execute<{version:string;published:boolean;revision:number;items:Scope[]|null;modules:string[];day:string}>(sql`
      select r.version,r.status='published' published,r.revision,r.released_at::text as "day",
        array(select unnest(r.module_ids) union select module_id from hdk_release_items where release_id=r.release_id and module_id is not null) modules,
        (select s.items from hdk_release_scopes s where s.release_id=r.release_id and s.revision=r.revision and s.published limit 1) items
      from hdk_releases r where release_id=${id}`)).rows[0];
    if(!r) throw new HdkError('forbidden');
    const items=r.published?r.items:await draft(tx,id,r.revision);
    const checks=(await tx.execute<Check>(sql`select c.check_id id,a.number,c.locale,c.due_on due,c.verdict,p.version_id version,c.owner_id owner,
      c.due_on<=now() as "dueNow", c.verdict in ('updated','unchanged') done,
      case when c.verdict='pending' then now()>c.due_on else c.modified_on>c.due_on end late,
      a.owner_id=app.user_uuid() or app.kb_level(a.space_id)>=${KB_LEVELS.publisher} writable
      from hdk_release_checks c join hdk_articles a using(article_id)
      left join hdk_published p on p.article_id=a.article_id and p.locale=c.locale
      where c.release_id=${id} and c.revision=${r.revision} order by c.verdict='pending' desc,a.number,c.locale`)).rows;
    const impact=r.published&&r.modules.length?await releaseImpact(tx,r.day,r.modules):null;
    return {...r,items,checks,impact};
  });
}

export async function resolveReleaseCheck(ctx:StaffContext,input:unknown) {
  if(ctx.actor.type!=='staff')throw new HdkError('forbidden');
  const a=parseOrThrow(z.strictObject({id:z.uuid(),version:z.uuid().nullable(),unaffected:z.boolean(),reason:z.enum(['done','newScope','otherAudience']).default('done')}),input);
  if(a.unaffected===(a.reason==='done'))throw new HdkError('invalid_input');
  await withActor(ctx.actor,async tx=>{
    const result=await tx.execute<{release_id:string}>(sql`
      update hdk_release_checks c set reviewer_id=app.user_uuid(),
        final_id=${a.unaffected?null:a.version}::uuid,verdict=case when ${a.unaffected} then 'unaffected'
          when c.initial_id=${a.version}::uuid then 'unchanged' else 'updated' end
      from hdk_articles a where a.article_id=c.article_id and c.check_id=${a.id} and c.verdict='pending'
        and (a.owner_id=app.user_uuid() or app.kb_level(a.space_id)>=${KB_LEVELS.publisher})
        and (${a.unaffected} or exists (select from hdk_published p where p.article_id=c.article_id and p.locale=c.locale
          and p.version_id=${a.version}::uuid and not p.is_machine and not p.is_outdated
          and (select v.verdict from hdk_material_reviews v where v.version_id=p.version_id and v.fingerprint=${publicationHash}
            and v.created_on>=c.created_on order by v.created_on desc,v.review_id desc limit 1)='passed'))
      returning c.release_id`);
    if(!result.rows[0])throw new HdkError('not_ready');
    await writeAudit(tx,{action:'qa.release',objectType:'kb_release',objectId:result.rows[0].release_id,diff:{check:a.id,unaffected:a.unaffected,reason:a.reason}});
  });
}
