import 'server-only';
import { sql, type SQL } from 'drizzle-orm';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { policyFiles, type StaffContext, writeAudit } from '@/modules/hdc/api';
import { HdkError, parseOrThrow } from '../error';
import { conclusion, marks, type Mark } from '../review-policy';
import { contentAccess } from './content-review';
import { unlinkedSources } from './inventory';
import { KB_LEVELS } from '../pref';

const fields = {
  glossary: 'term_id',
  templates: 'article_template_id',
  blocks: 'block_id',
  files: 'file_id',
  images: 'media_id',
  links: 'check_id',
  context: 'link_id',
  playbooks: 'playbook_id',
  replies: 'reply_template_id',
  macros: 'macro_id',
  channel: 'channel_template_id',
  problems: 'problem_id',
  notices: 'announcement_id',
  mailings: 'broadcast_id',
  policy: 'policy_id',
} as const;
export type InventoryKind = keyof typeof fields;
type Sources = Record<Exclude<InventoryKind, 'policy'>, SQL>;
const kind = z.enum(Object.keys(fields) as [InventoryKind, ...InventoryKind[]]);
const knowledge = new Set<InventoryKind>(['glossary', 'templates', 'blocks', 'files', 'images', 'links', 'context']);
const filters = ['all', 'unreviewed', 'working', 'unowned', 'issue', 'critical', 'ready', 'gaps'] as const;
const input = z.strictObject({
  kind: kind.optional(),
  filter: z.enum(filters).default('all'),
  page: z.coerce.number().int().min(1).max(1000000).default(1),
  loose: z.coerce.number().int().min(1).max(1000000).default(1),
});
const decision = z.strictObject({
  kind, id: z.uuid(), previous: z.uuid().nullable(), fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  checks: z.array(z.enum(marks)).length(3),
});
const pageSize = 10;

type Total = {
  total:number; unreviewed:number; working:number; unowned:number; gaps:number;
  critical:number; issue:number; checked:number; ready:number;
};
type History = { current:boolean; verdict:Mark; reviewer:string; at:string; checks:Mark[] };
type Item = {
  related: {number:string;locale:string}[];
  id:string; label:string|null; lang:string|null; dest:string|null; owner:string|null; editable:boolean;
  gap:boolean; impact:number|null; fingerprint:string; latest:string|null; signal:string|null;
  verdict:Mark|null; checks:Mark[]|null; history:History[];
};
type Summary = Total & {kind:InventoryKind};
type Detail = Summary & { matched:number; items:Item[] };
type Unlinked = { total:number; items: Pick<Item,'id'|'label'|'dest'>[] };

async function unlinkedItems(ctx: StaffContext, key: 'files'|'images', page: number) {
  const result = await withActor(ctx.actor,tx=>tx.execute<Unlinked>(sql`
    with unmatched as (${unlinkedSources[key]}),
      listed as (select * from unmatched order by id limit ${pageSize} offset ${(page-1)*pageSize})
    select count(*)::int total,coalesce((select jsonb_agg(listed order by id) from listed),'[]') items
    from unmatched`));
  return result.rows[0]!;
}

async function authorize(ctx: StaffContext, selected?: InventoryKind) {
  if (ctx?.actor?.type !== 'staff' || (selected && !knowledge.has(selected) && ctx.actor.staffRole !== 'admin'))
    throw new HdkError('forbidden');
  if (!(await contentAccess(ctx)).documents) throw new HdkError('forbidden');
}

// В комплекте учитываются только файлы своего языка. Текст и адреса в реестр не передаются.
type Bundle = Awaited<ReturnType<typeof policyFiles>>;
function source(sources: Sources, key: InventoryKind, bundle: Bundle) {
  if (key !== 'policy') return sources[key];
  if (!bundle) throw new HdkError('conflict');
  return sql`select '00000000-0000-4000-8000-000000000057'::uuid id,${bundle.version}::text label,null::text dest,
    ${bundle.files.map(f=>f.locale.toUpperCase()).join(' · ')}::text lang,null::uuid owner,${bundle.files.length !== 3}::boolean gap,
    null::int impact,true editable,null::text signal,${JSON.stringify(bundle)}::jsonb revision where app.staff_role()='admin'`;
}

function objects(key: InventoryKind, query: SQL) {
  const field = sql.identifier(fields[key]);
  // При смене редакции старая оценка видна только в истории. Связь через ключ одного конкретного вида.
  return sql`with versions as (
    select id,label,lang,dest,owner,coalesce(editable,false) editable,gap,impact,signal,
      encode(sha256(convert_to(revision::text,'UTF8')),'hex') fingerprint from (${query}) s
  ), observed as (
    select v.id,v.label,v.lang,v.dest,v.editable,v.gap,v.impact,v.signal,v.fingerprint,
      coalesce(v.owner,last_check.reviewer_id) as owner,last_check.review_id latest,
      case when v.fingerprint=last_check.fingerprint then last_check.verdict end verdict,
      case when v.fingerprint=last_check.fingerprint then last_check.checks end checks
    from versions v left join lateral (
      select review_id,reviewer_id,verdict,checks,fingerprint from hdk_inventory_reviews
      where ${field}=v.id order by created_on desc,review_id desc limit 1
    ) last_check on true
  ), facts as (
    select o.*,verdict is null unreviewed,verdict='pending' working,owner is null unowned,
      verdict='issue' issue,verdict='critical' critical,verdict in ('passed','critical','issue') checked,
      verdict='passed' and (not gap or ${key==='mailings'}) ready
    from observed o
  )`;
}

// Ту же опубликованную копию показываем только тем, кто может открыть её пространство.
function relatedTo(key:InventoryKind) {
  if (key !== 'blocks' && key !== 'images') return sql`'[]'::jsonb`;
  const usages = key === 'blocks' ? sql`hdk_reusable_block_usages` : sql`hdk_media_usages`;
  const field = sql.identifier(fields[key]);
  return sql`coalesce((select jsonb_agg(items) from (
    select distinct pub.article_number::text as number,pub.locale
    from ${usages} u join hdk_published pub using(version_id)
    where u.${field}=p.id and app.kb_level(pub.space_id)>=${KB_LEVELS.author}
    order by number,pub.locale limit 12
  ) items),'[]')`;
}

const counts = sql`count(*)::int total,count(*) filter(where gap)::int gaps,
  count(*) filter(where unreviewed)::int unreviewed,count(*) filter(where unowned)::int unowned,
  count(*) filter(where working)::int working,count(*) filter(where issue)::int issue,
  count(*) filter(where critical)::int critical,count(*) filter(where checked)::int checked,
  count(*) filter(where ready)::int ready`;

export async function inventoryReport(ctx: StaffContext, sources: Sources, query: unknown) {
  const args = parseOrThrow(input, query);
  const key = args.kind;
  await authorize(ctx,key);
  const rows: Summary[] = [];
  const errors: InventoryKind[] = [];
  const admin = ctx.actor.staffRole === 'admin';
  let bundle: Bundle = null;
  if (admin && (!key || key==='policy')) {
    try { bundle = await policyFiles(); } catch { errors.push('policy'); }
  }
  let detail: Detail | null = null;
  if (key) {
    if (key==='policy' && !bundle) throw new HdkError('conflict');
    const field = sql.identifier(fields[key]);
    const selected = args.filter==='all' ? sql`true` : sql.identifier(args.filter==='gaps'?'gap':args.filter);
    const result = await withActor(ctx.actor,tx=>tx.execute<Total & {matched:number;items:Item[]}>(sql`
      ${objects(key,source(sources,key,bundle))},
      filtered as (select * from facts where ${selected}),
      page as (select * from filtered order by critical desc nulls last,issue desc nulls last,gap desc,label,id
        limit ${pageSize} offset ${(args.page-1)*pageSize}),
      listed as (select p.*,${relatedTo(key)} related,coalesce((select jsonb_agg(h) from (
          select fingerprint=p.fingerprint as current,verdict,checks,reviewer_id reviewer,created_on as at
          from hdk_inventory_reviews where ${field}=p.id order by created_on desc,review_id desc limit 5
        ) h),'[]') history from page p)
      select ${counts},(select count(*)::int from filtered) matched,
        coalesce((select jsonb_agg(listed order by critical desc nulls last,issue desc nulls last,gap desc,label,id)
          from listed),'[]') items from facts`));
    detail = { ...result.rows[0]!,kind:key };
  } else {
    const kinds = kind.options.filter(k=>(admin || knowledge.has(k)) && (k!=='policy'||bundle));
    // Сбой одного источника виден отдельно. Ограничиваем число одновременно занятых соединений.
    for (let i=0; i<kinds.length; i+=3) {
      const chunk=kinds.slice(i,i+3);
      const batch = await Promise.allSettled(chunk.map(async k=>{
        const result = await withActor(ctx.actor,tx=>tx.execute<Total>(sql`
          ${objects(k,source(sources,k,bundle))} select ${counts} from facts`));
        return {kind:k,...result.rows[0]!};
      }));
      batch.forEach((r,j)=>r.status==='fulfilled'?rows.push(r.value):errors.push(chunk[j]!));
    }
    rows.sort((a,b)=>b.critical-a.critical||b.issue-a.issue||b.gaps-a.gaps||b.unreviewed-a.unreviewed);
  }
  const unlinked = key==='files'||key==='images' ? await unlinkedItems(ctx,key,args.loose) : null;
  return { rows, detail, errors, args, filters, pageSize, bundle, admin, unlinked };
}

export async function saveInventoryReview(ctx: StaffContext, sources: Sources, input: unknown) {
  const args = parseOrThrow(decision,input);
  const key = args.kind;
  await authorize(ctx,key);
  const field = sql.identifier(fields[key]);
  const query = source(sources,key,key==='policy'?await policyFiles():null);
  const verdict = conclusion(args.checks);
  await withActor(ctx.actor,async tx=>{
    // Включая первую проверку (previous_id IS NULL), одну форму можно принять только однажды.
    const saved = await tx.execute(sql`${objects(key,query)}
      insert into hdk_inventory_reviews(${field},previous_id,fingerprint,reviewer_id,verdict,checks)
      select id,latest,fingerprint,app.user_uuid(),${verdict},${JSON.stringify(args.checks)}::jsonb
        from facts where id=${args.id} and editable and fingerprint=${args.fingerprint}
          and latest is not distinct from ${args.previous}::uuid
      on conflict do nothing`);
    if (!saved.rowCount) throw new HdkError('conflict');
    await writeAudit(tx,{action:'qa.material',objectType:'kb_inventory',objectId:args.id,diff:{kind:key,verdict}});
  });
}
