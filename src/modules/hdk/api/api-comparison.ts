import 'server-only';
import { sql } from 'drizzle-orm';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import { withActor } from '@/db/with-actor';
import { type StaffContext, writeAudit } from '@/modules/hdc/api';
import { compareContracts, type Profiles } from '../api-diff';
import { requiredLanguages, type Operation } from '../review-policy';
import { publicationHash } from '../core/review-hash';
import { HdkError, parseOrThrow } from '../error';
import { canEditReleases, hasHiddenReleaseArticlesTx } from './release-editor';

type Version={id:string;space:string;code:string;service:string;version:string;audience:string;complete:boolean;tag:string;expected:number};
type Pair={base:string;target:string;active:boolean};
type Document={id:string;operations:Operation[];profiles:Profiles|null};
type Link={id:string;operation:string;number:string;section:string;locale:string;original:string;valid:boolean;verdict:string};
type Affected=Pick<Link,'number'|'section'|'locale'|'valid'|'verdict'>&{origin:'before'|'after'|'both'};
type Result=Awaited<ReturnType<typeof inspect>>;
const uuid=z.uuid();

async function selectedPairs(tx:Tx,release:string,revision:number) {
  return (await tx.execute<Pair>(sql`
    select distinct on (c.space_id,c.service,c.audience) p.base_id as base,p.target_id as target,p.is_active as active
    from hdk_release_api_pairs p join hdk_api_catalogs c on c.catalog_id=p.target_id
      join hdk_releases r on r.release_id=p.release_id and r.revision=p.revision
    where r.release_id=${release} and r.revision=${revision} and r.status='draft'
    order by c.space_id,c.service,c.audience,p.pair_id desc`)).rows.filter(p=>p.active);
}

async function versions(tx:Tx) {
  return (await tx.execute<Version>(sql`select catalog_id id,c.space_id space,s.code,c.service,c.version,c.audience,
      c.complete,c.expected,left(c.fingerprint,7) tag
    from hdk_api_catalogs c join hdk_spaces s on s.space_id=c.space_id
    order by c.created_on desc,c.catalog_id desc`)).rows;
}
const same=(a:Version,b:Version)=>a.service===b.service&&a.space===b.space&&a.audience===b.audience;

async function inspect(tx:Tx,base:Version,target:Version) {
  const docs=(await tx.execute<Document>(sql`select catalog_id id,operations,profiles from hdk_api_catalogs
    left join hdk_api_profiles using(catalog_id) where catalog_id in (${base.id},${target.id})`)).rows;
  const previous=docs.find(d=>d.id===base.id),current=docs.find(d=>d.id===target.id);
  if(!previous||!current)throw new HdkError('forbidden');
  const changes=compareContracts(previous,current);
  const languages=(await tx.execute<{extra:string[]}>(sql`select settings->'languages' extra from hdk_review_scopes
    where space_id=${target.space} order by created_on desc,scope_id desc limit 1`)).rows[0]?.extra??[];
  const links=(await tx.execute<Link>(sql`select distinct on (l.catalog_id,l.operation,a.article_id,v.locale,l.section)
      l.catalog_id id,l.operation,a.number,l.section,v.locale,a.original_locale original,l.verdict,
      coalesce(p.version_id=l.version_id and l.fingerprint=${publicationHash}
        and (c.audience='internal' or p.audience=c.audience or p.audience='public')
        and not p.is_outdated and not p.is_machine and a.needs_review_reason is null
        and (a.verified_until is null or a.verified_until >= (now() at time zone 'Asia/Tashkent')::date),false) valid
    from hdk_api_links l join hdk_articles a using(article_id)
      join hdk_api_catalogs c on c.catalog_id=l.catalog_id and c.space_id=a.space_id
      join hdk_article_versions v on v.version_id=l.version_id and v.article_id=a.article_id
      left join hdk_published p on p.article_id=a.article_id and p.locale=v.locale
    where l.catalog_id in (${base.id},${target.id}) and a.status='active'
    order by l.catalog_id,l.operation,a.article_id,v.locale,l.section,l.created_on desc,l.link_id desc`)).rows;
  const rows=changes.map(row=>{
    const relevant=links.filter(l=>l.id===target.id?l.operation===row.key:l.operation===row.oldKey);
    const articles=new Map<string,Affected>();
    for(const l of relevant) {
      const key=JSON.stringify([l.number,l.locale,l.section]);
      const {number,locale,section,valid,verdict}=l;
      const prior=articles.get(key);
      const article={number,locale,section,valid,verdict};
      if(!prior)articles.set(key,{...article,origin:l.id===target.id?'after':'before'});
      else articles.set(key,{...(l.id===target.id?article:prior),origin:'both'});
    }
    const affected=[...articles.values()];
    const quality=current.operations.find(o=>o.key===row.key)?.quality;
    const missing=row.change==='removed'?[]:requiredLanguages(target.audience,'ru',[...languages,...relevant.map(l=>l.original)])
      .filter(lang=>!affected.some(a=>a.locale===lang&&a.origin!=='before'&&a.valid&&a.verdict==='passed'));
    const invalid=quality?.state==='invalid';
    const docRisk=!!missing.length||invalid||affected.some(a=>a.origin==='before'||!a.valid||a.verdict!=='passed');
    return {...row,articles:affected,missing,invalid,docRisk};
  });
  return {rows,legacy:docs.filter(d=>!d.profiles).map(d=>d.id)};
}

function counts(rows:Result['rows']) {
  return {
    breaking:rows.filter(r=>r.risk==='breaking').length,
    review:rows.filter(r=>r.risk==='review').length,
    docs:rows.filter(r=>r.docRisk).length,
    articles:new Set(rows.flatMap(r=>r.articles.map(a=>a.number))).size,
  };
}

export async function apiComparison(ctx:StaffContext,input:unknown) {
  if(ctx.actor.type!=='staff')throw new HdkError('forbidden');
  const args=parseOrThrow(z.strictObject({base:uuid.optional(),target:uuid.optional(),release:uuid.optional()}),input);
  return withActor(ctx.actor,async tx=>{
    const catalogs=await versions(tx);
    const target=args.target?catalogs.find(c=>c.id===args.target):catalogs[0];
    if(args.target&&!target)throw new HdkError('forbidden');
    const candidates=target?catalogs.filter(c=>c.id!==target.id&&c.complete&&same(c,target)):[];
    const base=args.base?candidates.find(c=>c.id===args.base):target&&candidates.find(c=>catalogs.indexOf(c)>catalogs.indexOf(target));
    if(args.base&&!base)throw new HdkError('invalid_input');
    const draft=args.release&&canEditReleases(ctx)?(await tx.execute<{id:string;revision:number;version:string}>(sql`
      select release_id id,revision,version from hdk_releases where status='draft' and release_id=${args.release}`)).rows[0]:undefined;
    if(args.release&&(!draft||await hasHiddenReleaseArticlesTx(tx,args.release)))throw new HdkError('forbidden');
    const pairs=draft?await selectedPairs(tx,draft.id,draft.revision):[];
    const assigned=target&&pairs.find(p=>catalogs.some(c=>c.id===p.target&&same(c,target)));
    const {rows,legacy}=target?.complete&&base?await inspect(tx,base,target):{rows:[],legacy:[]};
    const status=!target?'empty':!target.complete?'incomplete':!base?'first':legacy.length?'legacy':'ready';
    return {catalogs,target,candidates,base,status,rows,legacy,draft,assigned,...counts(rows)};
  });
}

export async function chooseReleasePair(ctx:StaffContext,input:unknown) {
  if(!canEditReleases(ctx))throw new HdkError('forbidden');
  const a=parseOrThrow(z.strictObject({release:uuid,revision:z.coerce.number().int(),base:uuid,target:uuid,active:z.boolean()}),input);
  await withActor(ctx.actor,async tx=>{
    const lock=await tx.execute(sql`select from hdk_releases where release_id=${a.release}
      and revision=${a.revision} and status='draft' for update`);
    if(!lock.rowCount||await hasHiddenReleaseArticlesTx(tx,a.release))throw new HdkError('conflict');
    const pairs=await selectedPairs(tx,a.release,a.revision);
    const current=pairs.some(p=>p.base===a.base&&p.target===a.target);
    if(a.active===current)throw new HdkError('conflict');
    const saved=await tx.execute(sql`insert into hdk_release_api_pairs(release_id,revision,base_id,target_id,is_active,reviewer_id)
      select ${a.release},${a.revision},b.catalog_id,t.catalog_id,${a.active},app.user_uuid()
      from hdk_api_catalogs b join hdk_api_catalogs t using(space_id,service,audience)
      where b.catalog_id=${a.base} and t.catalog_id=${a.target} and b.catalog_id<>t.catalog_id and b.complete and t.complete`);
    if(!saved.rowCount)throw new HdkError('invalid_input');
    await writeAudit(tx,{action:'qa.release',objectType:'kb_release',objectId:a.release,
      diff:{revision:a.revision,base:a.base,target:a.target,active:a.active}});
  });
}

// Данные о публикациях и их доступности меняются. При открытии черновика пересчитываем
// сводку по тем же правилам и с теми же правами, что и при разборе отдельной операции.
export async function draftApiRisks(ctx:StaffContext,id:string,revision:number) {
  if(!canEditReleases(ctx))throw new HdkError('forbidden');
  return withActor(ctx.actor,async tx=>{
    const pairs=await selectedPairs(tx,id,revision);
    const catalogs=pairs.length?await versions(tx):[];
    const results=[];
    for(const pair of pairs) {
      const base=catalogs.find(c=>c.id===pair.base),target=catalogs.find(c=>c.id===pair.target);
      if(!base||!target)continue;
      const {rows,legacy}=await inspect(tx,base,target);
      results.push({...pair,service:target.service,code:target.code,audience:target.audience,from:base.version,to:target.version,
        legacy:!!legacy.length,...counts(rows)});
    }
    return results;
  });
}
