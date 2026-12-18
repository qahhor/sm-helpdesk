import 'server-only';
import { buildProfiles, compareContracts, type Profiles } from '../api-diff';
import { budget, record } from '../schema-example';
import { checkArticle } from '../openapi-quality';
export type { Quality } from '../openapi-quality';
import { KB_LEVELS } from '../pref';
import { TICKET_TYPES } from '@/modules/hdt/pref';
import { moduleCodesTx } from '@/modules/hdr/api';
import { sql } from 'drizzle-orm';
import * as z from 'zod';
import { parse as parseYaml } from 'yaml';
import { withActor } from '@/db/with-actor';
import { type StaffContext, writeAudit } from '@/modules/hdc/api';
import { HdkError, parseOrThrow } from '../error';
import { catalog, conclusion, criteria, digest, locales, marks, methodCriteria, type Mark, type Operation } from '../review-policy';

export { criteria, locales, marks, methodCriteria } from '../review-policy';
const page = z.coerce.number().int().min(1).max(100000).default(1);
const ref = z.string().trim().min(1).max(64).regex(/^[\p{L}\p{N} ._/#-]+$/u);
const uuid = z.uuid();
const guard = (ctx: StaffContext) => {
  if (ctx.actor.type !== 'staff') throw new HdkError('forbidden');
};
import { publicationHash as pub } from '../core/review-hash';
const space = sql`a.space_id=any((select app.kb_spaces(2))::uuid[])`;
const active = sql`not p.is_outdated and not p.is_machine and a.needs_review_reason is null
  and (a.verified_until is null or a.verified_until >= (now() at time zone 'Asia/Tashkent')::date)`;
const lang = sql`l.locale='ru' or l.locale=a.original_locale or a.audience='public'
  or (a.audience='clients' and l.locale='uz') or coalesce(sc.settings->'languages' ? l.locale,false)`;
const readScope = sql`left join lateral (select settings from hdk_review_scopes
  where space_id=a.space_id order by created_on desc,scope_id desc limit 1) sc on true`;
const proof = sql`left join lateral (select r.verdict,r.created_on,r.reference,r.checks from hdk_material_reviews r
  where r.article_id=a.article_id and r.version_id=p.version_id and r.fingerprint=${pub}
  order by r.created_on desc,r.review_id desc limit 1) v on true`;

type Material = {
  article: string; number: string; title: string; space: string; code: string; locale: string; type: string;
  version: string | null; fingerprint: string; revision: number | null; verdict: Mark | null; valid: boolean;
  tasks:{id:string;release:string;due:string;late:boolean}[]; responsible:boolean;
  writable: boolean; reference: string | null; checks: Mark[]; votes: number; helpful: number; reviewed: Date | null;
};
const mandatory = z.strictObject({ moduleId:uuid.nullable(), type:z.enum(TICKET_TYPES), title:ref });
type Process = z.infer<typeof mandatory>;
type Scope = {space:string; code:string; languages:string[]; processes:Process[]};

export async function requiredCases(ctx:StaffContext) {
  guard(ctx);
  const rows=await withActor(ctx.actor,tx=>tx.execute<{processes:unknown}>(sql`
    select distinct on (space_id) settings->'processes' processes from hdk_review_scopes
      order by space_id,created_on desc,scope_id desc`));
  return rows.rows.flatMap(row=>z.array(mandatory).safeParse(row.processes).data??[]);
}
const perPage = 12;
export async function materialReport(ctx: StaffContext, input: unknown) {
  guard(ctx);
  const args = parseOrThrow(z.object({page, filter:z.enum(['all','missing','passed','issue','critical','pending','reviewDue']).default('all'), space:uuid.optional()}),input);
  return withActor(ctx.actor,async tx=>{
    const spaces = await tx.execute<Scope>(sql`select a.space_id space,a.code,sc.settings->'languages' languages,
      sc.settings->'processes' processes from hdk_spaces a ${readScope} where app.kb_level(a.space_id)>=${KB_LEVELS.manager} order by code`);
    const result = await tx.execute<{
      total:number; checked:number; passed:number; ready:number; critical:number; missing:number; matched:number; items:Material[];
    }>(sql`with pairs as (
      select a.article_id article,a.number::text number,a.type,s.space_id space,s.code,l.locale,p.title,
        p.version_id version,${pub} fingerprint,ver.number revision,${active} valid,
        v.checks,coalesce(v.reference,p.product_version) reference,v.created_on reviewed,
        case when p.version_id is null then 'missing' else coalesce(v.verdict,'pending') end verdict,
        (a.owner_id=app.user_uuid() or app.kb_level(s.space_id)>=${KB_LEVELS.publisher}) responsible,
        (a.owner_id=app.user_uuid() or app.kb_level(s.space_id)>=${KB_LEVELS.publisher})
          and coalesce(ver.created_by,'')<>app.user_uuid()::text writable
      from hdk_articles a join hdk_spaces s using(space_id)
      cross join unnest(array['ru','uz','en']) l(locale)
      ${readScope}
      left join hdk_published p on p.article_id=a.article_id and p.locale=l.locale
      left join hdk_article_versions ver on ver.version_id=p.version_id
      ${proof}
      where a.status='active' and ${space} and (${lang})
        ${args.space ? sql`and a.space_id=${args.space}` : sql``}
    ), filtered as (select * from pairs where ${args.filter==='all'?sql`true`:args.filter==='reviewDue'
      ?sql`exists(select from hdk_release_checks c where c.article_id=pairs.article and c.locale=pairs.locale and c.verdict='pending')`
      :sql`verdict=${args.filter}`}),
    listed as (select f.*,coalesce((select jsonb_agg(jsonb_build_object(
      'id',c.check_id,'release',r.version,'due',c.due_on,'late',c.due_on<now()) order by c.due_on)
      from hdk_release_checks c join hdk_releases r using(release_id) where c.article_id=f.article and c.locale=f.locale
        and c.verdict='pending'),'[]') tasks,(select count(*) from hdk_feedback where version_id=f.version and locale=f.locale) votes,
      (select count(*) from hdk_feedback where version_id=f.version and locale=f.locale and helpful) helpful
      from filtered f order by (verdict='critical') desc,(verdict='issue') desc,number::bigint,locale
      limit ${perPage} offset ${(args.page-1)*perPage})
    select count(*)::int total,count(*) filter(where verdict in ('passed','issue','critical'))::int checked,
      count(*) filter(where verdict='passed')::int passed,count(*) filter(where verdict='passed' and valid)::int ready,
      count(*) filter(where verdict='critical')::int critical,count(*) filter(where verdict='missing')::int missing,
      (select count(*)::int from filtered) matched, coalesce((select jsonb_agg(listed) from listed),'[]') items from pairs`);
    return {...result.rows[0]!,spaces:spaces.rows,args};
  });
}

export async function saveScope(ctx: StaffContext,input:unknown) {
  guard(ctx);
  const args=parseOrThrow(z.strictObject({space:uuid,languages:z.array(z.enum(locales)).max(3), processes:z.array(mandatory).max(40)}),input);
  await withActor(ctx.actor,async tx=>{
    const processes=[...new Map(args.processes.map(p=>[JSON.stringify(p),p])).values()];
    const modules=new Set(processes.flatMap(p=>p.moduleId?[p.moduleId]:[]));
    if((await moduleCodesTx(tx,[...modules])).size!==modules.size) throw new HdkError('invalid_input');
    const saved=await tx.execute(sql`insert into hdk_review_scopes(space_id,settings,reviewer_id)
      select space_id,${JSON.stringify({languages:args.languages,processes})}::jsonb,app.user_uuid()
      from hdk_spaces where space_id=${args.space} and app.kb_level(space_id)>=${KB_LEVELS.manager}`);
    if(!saved.rowCount) throw new HdkError('forbidden');
    await writeAudit(tx,{action:'qa.material',objectType:'kb_space',objectId:args.space,diff:{languages:args.languages}});
  });
}

export async function reviewMaterial(ctx:StaffContext,input:unknown) {
  guard(ctx);
  const a=parseOrThrow(z.strictObject({version:uuid,fingerprint:z.string().length(32),reference:ref,checks:z.array(z.enum(marks)).length(criteria.length)}),input);
  const verdict=conclusion(a.checks);
  await withActor(ctx.actor,async tx=>{
    const result=await tx.execute(sql`insert into hdk_material_reviews(article_id,version_id,fingerprint,checks,reference,verdict,reviewer_id)
      select a.article_id,p.version_id,${pub},${JSON.stringify(a.checks)}::jsonb,${a.reference},${verdict},app.user_uuid()
      from hdk_published p join hdk_articles a using(article_id) join hdk_article_versions v on v.version_id=p.version_id
      where p.version_id=${a.version} and ${pub}=${a.fingerprint} and a.status='active' and ${space}
        and (a.owner_id=app.user_uuid() or app.kb_level(a.space_id)>=${KB_LEVELS.publisher})
        and coalesce(v.created_by,'')<>app.user_uuid()::text returning article_id`);
    if(!result.rowCount) throw new HdkError('conflict');
    await writeAudit(tx,{action:'qa.material',objectType:'article',objectId:String(result.rows[0]!.article_id),diff:{verdict}});
  });
}

const fileSource = z.string().min(1).max(900000);

function parseContract(source:string) {
  try {
    if (Buffer.byteLength(source)>900000) throw new HdkError('invalid_input');
    const spec:unknown=parseYaml(source,{maxAliasCount:0,uniqueKeys:true,schema:'core'});
    if (!record(spec)) throw new HdkError('invalid_input');
    const pending:[unknown,number][]=[[spec,0]];
    let count=0;
    while (pending.length) {
      const [v,d]=pending.pop()!;
      if (++count>120000 || d>90 || (typeof v==='number' && !Number.isFinite(v))) throw new HdkError('invalid_input');
      if (record(v) || Array.isArray(v)) for (const sub of Object.values(v)) pending.push([sub,d+1]);
    }
    return spec;
  } catch { throw new HdkError('invalid_input'); }
}

export async function saveCatalog(ctx: StaffContext,input:unknown) {
  guard(ctx);
  const args=parseOrThrow(z.strictObject({space:uuid,service:ref,audience:z.enum(['clients','internal','public']),
    expected:z.coerce.number().int().min(1).max(1000000),source:fileSource}),input);
  const spec=parseContract(args.source);
  const {info}=parseOrThrow(z.object({info:z.object({version:ref})}),spec);
  const data=catalog(spec,args.expected);
  const hash=digest(spec);
  const profiles=data.complete?buildProfiles(spec,data.operations):null;
  return withActor(ctx.actor,async tx=>{
    const result=await tx.execute<{id:string}>(sql`insert into hdk_api_catalogs(space_id,service,version,audience,fingerprint,operations,expected,complete,reviewer_id)
      select space_id,${args.service},${info.version},${args.audience},${hash},${JSON.stringify(data.operations)}::jsonb,
        ${args.expected},${data.complete},app.user_uuid() from hdk_spaces where space_id=${args.space} and app.kb_level(space_id)>=${KB_LEVELS.manager}
      on conflict do nothing returning catalog_id as id`);
    let id=result.rows[0]?.id;
    if (!id) {
      const existing=await tx.execute<{id:string}>(sql`select catalog_id as id from hdk_api_catalogs
        where space_id=${args.space} and service=${args.service} and version=${info.version} and audience=${args.audience}
        and fingerprint=${hash} and expected=${args.expected}`);
      if (!existing.rows[0]) throw new HdkError('conflict');
      id=existing.rows[0].id;
    }
    const saved=profiles&&await tx.execute(sql`insert into hdk_api_profiles(catalog_id,profiles)
      values (${id},${JSON.stringify(profiles)}::jsonb) on conflict do nothing`);
    if(result.rowCount||saved?.rowCount)
      await writeAudit(tx,{action:'qa.contract',objectType:'kb_space',objectId:args.space,diff:{complete:data.complete,operations:data.operations.length}});
    return id;
  });
}

type Catalog={id:string;space:string;service:string;version:string;audience:string;operations:Operation[];expected:number;complete:boolean};
type MethodLink={operation:string;verdict:Mark;number:string;section:string;checks:Mark[];valid:boolean};
export async function apiReport(ctx: StaffContext,input:unknown){
  guard(ctx);
  const args=parseOrThrow(z.object({page,locale:z.enum(locales),id:uuid.optional()}),input);
  return withActor(ctx.actor,async tx=>{
    const spaces=await tx.execute<{space:string;code:string}>(sql`select space_id space,code from hdk_spaces where app.kb_level(space_id)>=${KB_LEVELS.manager} order by code`);
    const catalogs=(await tx.execute<Omit<Catalog,'operations'>>(sql`select catalog_id id,space_id space,service,version,audience,expected,complete
      from hdk_api_catalogs order by created_on desc,catalog_id desc`)).rows;
    const entry=args.id?catalogs.find(r=>r.id===args.id):catalogs[0];
    if(args.id&&!entry)throw new HdkError('forbidden');
    const prev=entry&&catalogs.slice(catalogs.indexOf(entry)+1).find(c=>c.space===entry.space&&c.service===entry.service&&c.audience===entry.audience&&c.complete);
    const documents=entry?(await tx.execute<{id:string;operations:Operation[];profiles:Profiles|null}>(sql`select catalog_id id,operations,profiles
      from hdk_api_catalogs left join hdk_api_profiles using(catalog_id) where catalog_id in (${entry.id},${prev?.id??entry.id})`)).rows:[];
    const operations=documents.find(d=>d.id===entry?.id)?.operations;
    const selected=entry&&operations?{...entry,operations}:undefined;
    const links=selected?(await tx.execute<MethodLink>(sql`select distinct on (l.operation) l.operation,l.verdict,l.section,l.checks,
        a.number,${active} valid from hdk_api_links l join hdk_articles a using(article_id)
        join hdk_published p on p.article_id=a.article_id and p.version_id=l.version_id
      where l.catalog_id=${selected.id} and p.locale=${args.locale} and l.fingerprint=${pub} and a.status='active'
      order by l.operation,l.created_on desc,l.link_id desc`)).rows:[];
    const previous=documents.find(d=>d.id===prev?.id);
    const current=documents.find(d=>d.id===entry?.id);
    const changes=current&&previous&&selected?.complete?compareContracts(previous,current):[];
    const items=(selected?.operations??[]).map(op=>{
      const link=links.find(l=>l.operation===op.key);
      const delta=changes.find(c=>c.key===op.key);
      const ready=!!link?.valid && link.verdict==='passed' && op.quality?.state!=='invalid';
      return {...op,link,ready,change:delta?.reasons.some(r=>r.code==='limited')?null:delta?.change??null};
    });
    const removed=selected?.complete&&previous?previous.operations.filter(o=>changes.some(i=>i.key===o.key&&i.change==='removed')):[];
    return {spaces:spaces.rows,catalogs,selected,items,removed,locale:args.locale,page:args.page,perPage};
  });
}


// Разовая сверка. Источник не кэшируется. Проверяем текущую редакцию и язык под теми же правами,
// что и в отчёте. В ответе только координаты и коды, без тела документа, примера и заголовков.
export async function recheckApi(ctx: StaffContext,input:unknown) {
  guard(ctx);
  const args=parseOrThrow(z.strictObject({id:uuid,locale:z.enum(locales),source:fileSource}),input);
  const current=await withActor(ctx.actor,async tx=>(await tx.execute<{fingerprint:string;expected:number}>(sql`
    select fingerprint,expected from hdk_api_catalogs where catalog_id=${args.id}`)).rows[0]);
  if (!current) throw new HdkError('forbidden');
  const spec=parseContract(args.source);
  if (digest(spec)!==current.fingerprint) throw new HdkError('conflict');
  const data=catalog(spec,current.expected);
  const docs=await withActor(ctx.actor,async tx=>(await tx.execute<{
    operation:string;section:string;number:string;doc:unknown;version:string;
  }>(sql`
    with latest as (
      select distinct on (l.operation) l.operation,l.section,a.number,p.version_id,${active} valid
      from hdk_api_links l join hdk_articles a using(article_id)
        join hdk_published p on p.article_id=a.article_id and p.version_id=l.version_id
        join hdk_api_catalogs c on c.catalog_id=l.catalog_id and c.space_id=a.space_id
      where l.catalog_id=${args.id} and p.locale=${args.locale} and l.fingerprint=${pub} and a.status='active'
        and (c.audience='internal' or c.audience=p.audience or p.audience='public')
      order by l.operation,l.created_on desc,l.link_id desc
    ), sized as (
      select l.*,sum(octet_length(p.doc::text)) over(order by l.operation) bytes
      from latest l join hdk_published p using(version_id) where l.valid
    )
    select l.operation,l.section,l.number,l.version_id as version,
      case when l.bytes<=8000000 then p.doc end doc
    from sized l join hdk_published p using(version_id)`)).rows);
  const work=budget();
  const items=data.operations.map(op=>{
    const match=docs.find(d=>d.operation===op.key);
    const article=match?.doc?checkArticle(spec,op.key,match.section,match.doc,work):null;
    return {key:op.key,quality:op.quality!,number:match?.number??null,article};
  });
  return {items,locale:args.locale};
}

export async function reviewOperation(ctx:StaffContext,input:unknown){
  guard(ctx);
  const args=parseOrThrow(z.strictObject({id:uuid,operation:z.string().max(370),locale:z.enum(locales),
    section:z.string().trim().min(1).max(380).regex(/^[^\p{Cc}\p{Cf}<>]+$/u),
    number:z.coerce.number().int().positive(),checks:z.array(z.enum([...marks,'noBody'])).length(methodCriteria.length)}),input);
  const exempt=args.checks.some(m=>m==='noBody');
  if(args.checks.some((m,i)=>m==='noBody'&&methodCriteria[i]!=='body'))throw new HdkError('invalid_input');
  const verdict=conclusion(args.checks.map(m=>m==='noBody'?'passed':m));
  await withActor(ctx.actor,async tx=>{
    const result=await tx.execute(sql`insert into hdk_api_links(catalog_id,operation,article_id,version_id,fingerprint,section,checks,verdict,reviewer_id)
      select c.catalog_id,${args.operation},a.article_id,p.version_id,${pub},${args.section},${JSON.stringify(args.checks)}::jsonb,${verdict},app.user_uuid()
      from hdk_api_catalogs c join hdk_articles a using(space_id) join hdk_published p on p.article_id=a.article_id
        join hdk_article_versions v on v.version_id=p.version_id
      where c.catalog_id=${args.id} and a.number=${args.number} and a.status='active' and p.locale=${args.locale}
        and (c.audience='internal' or c.audience=p.audience or p.audience='public')
        and coalesce(v.created_by,'')<>app.user_uuid()::text
        and exists(select 1 from jsonb_array_elements(c.operations) op where op->>'key'=${args.operation}
          and (not ${exempt} or op->>'hasBody'='false')) returning article_id`);
    if(!result.rowCount) throw new HdkError('invalid_input');
    await writeAudit(tx,{action:'qa.contract',objectType:'article',objectId:String(result.rows[0]!.article_id),diff:{verdict}});
  });
}
