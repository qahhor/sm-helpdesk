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
import { requiredLanguages } from '../review-policy';
import { readiness, checkTotals } from '../release-quality';
import { RELEASE_SUBJECT_MARK } from '../release-draft';
import { publicationHash } from '../core/review-hash';

export const reasons = ['pending','required','noSteps','editorial'] as const;
type Check = {id:string;number:string;locale:string;due:Date;verdict:string;writable:boolean;late:boolean;done:boolean;dueNow:boolean;version:string|null;owner:string|null};
type Scope = {id:string; reason:typeof reasons[number]; ready:boolean; position:number;
  proof?:Record<string,string>; languages?:string[]; translated?:string[]};
type Item = Scope & {number:string|null; text:Record<string,string>; translated:string[]; hidden:boolean};
type Release={version:string;published:boolean;revision:number;items:Scope[]|null;modules:string[];day:string;
  audience:string;titles:string[];snapshot:Date|null;now:Date};

// Состояние обязательного языка определяется по той же публикации и её отпечатку, что в проверке статей.
// Текст пункта нужен только редактору при чтении. В историю попадают коды причин без текста и номеров статей.
async function releaseItems(tx:Tx,id:string,revision:number,history?:Scope[]|null) {
  const rows=await tx.execute<Item>(sql`
    select i.item_id id,i.position,coalesce(prev.item->>'reason','pending') reason,
      a.number::text as number,(i.article_id is not null and a.article_id is null) hidden,
      coalesce(copy.labels,'{}') as text,coalesce(copy.translated,'{}') translated,
      publishing.languages,publication.proof
    from hdk_release_items i join hdk_releases r using(release_id)
    left join hdk_articles a on a.article_id=i.article_id and app.kb_level(a.space_id)>=${KB_LEVELS.author}
    left join lateral (
      select jsonb_object_agg(t.locale,left(t.text,180)) labels,array_agg(t.locale) translated
      from hdk_release_item_translations t where t.item_id=i.item_id and btrim(t.text)<>''
        and strpos(t.text,${RELEASE_SUBJECT_MARK})=0
    ) copy on true
    left join lateral (select item from hdk_release_scopes s,jsonb_array_elements(s.items) item
      where s.release_id=i.release_id and s.revision=${revision} and not s.published and item->>'id'=i.item_id::text
      order by s.created_on desc,s.scope_id desc limit 1) prev on true
    left join lateral (select settings from hdk_review_scopes
      where space_id=a.space_id order by created_on desc,scope_id desc limit 1) sc on true
    cross join lateral (select array(select l from unnest(array['ru','uz','en']) l
      where l='ru' or r.audience='public' or (r.audience='clients' and l='uz')
        or coalesce(sc.settings->'languages' ? l,false)) languages) publishing
    left join lateral (
      select jsonb_object_agg(l.locale,case
        when i.article_id is null then 'unlinked'
        when a.article_id is null then 'hidden'
        when a.status<>'active' then 'inactive'
        when p.version_id is null then 'absent'
        when not (p.audience=r.audience or p.audience='public' or r.audience='internal') then 'audience'
        when p.is_machine then 'machine'
        when p.is_outdated or a.needs_review_reason is not null then 'outdated'
        when a.verified_until<(now() at time zone 'Asia/Tashkent')::date then 'expired'
        else coalesce((select v.verdict from hdk_material_reviews v
          where v.version_id=p.version_id and v.fingerprint=${publicationHash}
          order by v.created_on desc,v.review_id desc limit 1),'unreviewed') end) proof
      from unnest(array['ru','uz','en']) l(locale)
      left join hdk_published p on p.article_id=a.article_id and p.locale=l.locale
      where ${history===undefined} and (l.locale=any(publishing.languages) or l.locale=a.original_locale)
    ) publication on true
    where i.release_id=${id} order by i.position,i.item_id`);
  if(history!==undefined) {
    const visible=new Map(rows.rows.map(i=>[i.id,i]));
    return (history??[]).map(item=>{
      const current=visible.get(item.id);
      const hidden=!current||current.hidden;
      return {...item,number:current?.number??null,text:current?.text??{},hidden,
        translated:item.translated??current?.translated??[],proof:hidden?undefined:item.proof};
    });
  }
  return rows.rows.map(item=>({...item,ready:!!item.proof&&Object.keys(item.proof).length>0&&
    Object.values(item.proof).every(state=>state==='passed')}));
}

function summary(r:Release,items:Item[]){
  const languages=requiredLanguages(r.audience,'ru',items.flatMap(i=>i.languages??[]));
  return readiness(languages,r.titles,items);
}

const fields=sql`r.version,r.status='published' published,r.revision,r.audience,r.released_at::text as "day",now() as now,
  array(select locale from hdk_release_translations t where t.release_id=r.release_id and btrim(t.title)<>'') titles`;

export async function draftReadiness(ctx:StaffContext,id:string,revision:number) {
  if(!canEditReleases(ctx))throw new HdkError('forbidden');
  const input=parseOrThrow(z.strictObject({id:z.uuid(),revision:z.number().int().positive()}),{id,revision});
  return withActor(ctx.actor,async tx=>{
    const release=(await tx.execute<Release>(sql`select ${fields} from hdk_releases r where r.release_id=${input.id}
      and r.status='draft' and r.revision=${input.revision}`)).rows[0];
    if(!release)return null;
    return summary(release,await releaseItems(tx,id,revision));
  });
}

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
  const items=(await releaseItems(tx,id,revision-1)).map(({id,position,reason,ready,proof,languages,translated})=>
    ({id,position,reason,ready,proof,languages,translated}));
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
  const args=parseOrThrow(z.strictObject({id:z.uuid(),window:z.enum(['before','after']).optional(),
    module:z.uuid().optional(),page:z.coerce.number().int().min(1).max(1000000).default(1)}),input);
  const {id}=args;
  return withActor(ctx.actor,async tx=>{
    const r=(await tx.execute<Release>(sql`select ${fields},
        array(select unnest(r.module_ids) union select module_id from hdk_release_items where release_id=r.release_id and module_id is not null) modules,
        s.items,s.created_on snapshot
      from hdk_releases r left join lateral (select items,created_on from hdk_release_scopes s
        where s.release_id=r.release_id and s.revision=r.revision and s.published order by created_on desc,scope_id desc limit 1) s on true
      where r.release_id=${id}`)).rows[0];
    if(!r)throw new HdkError('forbidden');
    if(args.module&&(!args.window||!r.modules.includes(args.module)))throw new HdkError('invalid_input');
    const items=r.published&&!r.items?null:await releaseItems(tx,id,r.revision,r.published?r.items:undefined);
    const quality=items?summary(r,items):null;
    const checks=(await tx.execute<Check>(sql`select c.check_id id,a.number,c.locale,c.due_on due,c.verdict,p.version_id version,c.owner_id owner,
      c.due_on<=now() as "dueNow", c.verdict in ('updated','unchanged') done,
      case when c.verdict='pending' then now()>c.due_on else c.modified_on>c.due_on end late,
      a.owner_id=app.user_uuid() or app.kb_level(a.space_id)>=${KB_LEVELS.publisher} writable
      from hdk_release_checks c join hdk_articles a using(article_id)
      left join hdk_published p on p.article_id=a.article_id and p.locale=c.locale
      where c.release_id=${id} and c.revision=${r.revision} order by c.verdict='pending' desc,a.number,c.locale`)).rows;
    const result=r.published&&r.modules.length?await releaseImpact(tx,r.day,r.modules,r.version,args):null;
    const overlap=result?(await tx.execute<{id:string;version:string;day:string}>(sql`
      select other.release_id id,other.version,other.released_at::text as "day" from hdk_releases other
      where other.release_id<>${id} and other.status='published'
        and other.released_at between ${r.day}::date-7 and ${r.day}::date+7
        and other.released_at<=${result.rows[0]!.today}::date
        and (other.module_ids && ${sql.param(r.modules)}::uuid[]
          or exists(select 1 from hdk_release_items i where i.release_id=other.release_id
            and i.module_id=any(${sql.param(r.modules)}::uuid[])))
      order by other.released_at,other.version`)).rows:[];
    const analysis=result?{zone:result.zone,overlap,delta:result.delta,outages:result.outages,list:result.list}:null;
    return {...r,items,checks,quality,totals:checkTotals(checks),analysis,impact:result?.rows??null};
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
