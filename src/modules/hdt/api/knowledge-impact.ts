import 'server-only';
import { sql } from 'drizzle-orm';
import * as z from 'zod';
import { getEnv } from '@/env';
import { withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdc/api';
import { articleMetrics, type ArticleMetrics } from '@/modules/hdk/api/article-metrics';
import { gapRights } from '@/modules/hdk/api/gaps';
import { impactArticles, openedInSuggestion } from '@/modules/hdk/api/knowledge-impact';
import { listModuleOptions } from '@/modules/hdr/api';
import { HdtError } from '../error';
import { parseInput } from '../input';
import { helpLinkNumbers } from '../knowledge-share';
import { compareKnowledge, gapKey, knowledgeGroups, withoutLink, type Channel, type Observation } from '../knowledge-impact';
import { repeatTotals } from '../repeats';
import { canSeeBreakdown, periodInput } from './metrics/shared';
import { repeatOrigins } from './repeats';

const language = z.enum(['ru','uz','en']);
const moduleKey = z.union([z.uuid(),z.literal('none')]);
const page = z.coerce.number().int().min(1).max(100000).default(1);
const filters = periodInput.extend({
  locale: language.default('ru'), language: language.optional(), module: moduleKey.optional(),
  source: z.enum(['any','human','tez']).default('any'),
  channel: z.enum(['all','staff','tez','opened']).default('all'),
  article: z.coerce.number().int().positive().max(999999999999).optional(),
  gap: z.string().regex(/^(none|[a-f0-9-]{36})\/(ru|uz|en)$/).optional(),
  outcome: z.enum(['all','repeat','pending','reopened']).default('all'),
  page, cases: page, gaps: page,
});

type Traces = Map<string, Set<Channel>>;
type Origin = Awaited<ReturnType<typeof repeatOrigins>>['origins'][number];

// Срок отсечения берём в PostgreSQL по идентификатору события, не теряя микросекунды.
// Из текста публичного ответа извлекаются только номера ссылок Hub.
async function evidence(ctx: StaffContext, origins: Origin[], locale: z.infer<typeof language>) {
  const hub = getEnv().HUB_URL;
  const refs = new Map<string, Traces>();
  const ids = new Set<string>(), numbers = new Set<number>();
  function add(ticket: string, key: string | number, channel: Channel) {
    const trace = refs.get(ticket) ?? new Map<string, Set<Channel>>();
    const channels = trace.get(String(key)) ?? new Set<Channel>();
    channels.add(channel);
    trace.set(String(key), channels);
    refs.set(ticket, trace);
    if (typeof key === 'number') numbers.add(key);
    else if (z.uuid().safeParse(key).success) ids.add(key);
  }
  return withActor(ctx.actor, async tx => {
    if (origins.length) {
      const opened = await tx.execute<{ticket:string;id:string}>(sql`
        select distinct t.ticket_id ticket,d.id from hdt_tickets t join (${openedInSuggestion}) d
          on t.ticket_id=d.ticket_id and t.org_id=d.org_id and t.author_id=d.user_id and d.created_on<=t.created_on
        where t.ticket_id=any(${sql.param(origins.map(r=>r.ticket))}::uuid[])`);
      for (const r of opened.rows) add(r.ticket,r.id,'opened');
    }
    for (let start=0; start<origins.length; start+=500) {
      const events = origins.slice(start,start+500).map(r => r.solutionEvent);
      const messages = await tx.execute<{ticket:string;article:string|null;body:string|null}>(sql`
        select m.ticket_id ticket,case when m.author_type='ai' then m.ai_payload->>'articleId' end article,
          case when m.author_type='staff' then m.body end body
        from hdt_ticket_events e join hdt_ticket_messages m using(ticket_id)
        where e.event_id=any(${sql.param(events)}::uuid[]) and m.created_on<=e.created_on
          and not m.is_internal and not m.is_auto and (
            (m.author_type='staff' and m.body ilike '%/help/a/%')
            or (m.author_type='ai' and m.ai_payload->>'kind'='answer'))`);
      for (const m of messages.rows) {
        if (m.article) add(m.ticket,m.article,'tez');
        if (m.body) for (const n of helpLinkNumbers(m.body,hub)) add(m.ticket,n,'staff');
      }
    }
    const articles = await impactArticles(tx,[...ids],[...numbers],locale);
    const byNumber = new Map(articles.map(a => [a.number,a]));
    const byId = new Map(articles.map(a => [a.id,a]));
    function links(ticket:string) {
      const trace = refs.get(ticket);
      const available = new Map<number,Set<Channel>>();
      for (const [key,channels] of trace ?? []) {
        const article = byId.get(key) ?? byNumber.get(Number(key));
        if (!article) continue;
        const found = available.get(article.number) ?? new Set<Channel>();
        for (const c of channels) found.add(c);
        available.set(article.number,found);
      }
      return {links:[...available].map(([number,channels])=>({number,channels:[...channels]})),unverified:!!trace&&!available.size};
    }
    return {byNumber,links};
  });
}

function paginate<T>(rows:T[],requested:number,size:number) {
  const pages=Math.ceil(rows.length/size);
  const page=Math.min(requested,pages||1);
  return {page,pages,total:rows.length,items:rows.slice((page-1)*size,page*size)};
}

export async function knowledgeImpact(ctx: StaffContext, input: unknown, now=new Date()) {
  if (!canSeeBreakdown(ctx) || !(await gapRights(ctx)).read) throw new HdtError('forbidden');
  const args=parseInput(filters,input);
  const {origins,data,capped}=await repeatOrigins(ctx,args,now);
  if (capped) return null;
  const modules=[...new Set(origins.map(r=>r.module??'none'))];
  const names=new Map((await listModuleOptions(ctx.actor,args.locale,modules.filter(m=>m!=='none'))).map(m=>[m.moduleId,m.name]));
  const selected=origins.filter(r=>(!args.module||(r.module??'none')===args.module)&&(!args.language||r.language===args.language));
  const {links,byNumber}=await evidence(ctx,selected,args.locale);
  const following=new Map<string,Observation['following']>();
  for(const r of data.rows) {
    if(!r.following||(!r.credited&&r.verdict!=='pending'))continue;
    const list=following.get(r.ticket)??[];
    list.push({number:r.following,confirmed:!!r.credited});
    following.set(r.ticket,list);
  }
  const rows:Observation[]=selected.map(r=>({...r,...links(r.ticket),following:following.get(r.ticket)??[]}));
  const {all,linked,without,unverified,articles,gaps}=knowledgeGroups(rows);
  const compare=compareKnowledge(rows);
  const channel=args.channel;
  const list=channel==='all'?articles:knowledgeGroups(rows.map(r=>({...r,links:r.links.filter(a=>a.channels.includes(channel))}))).articles;
  const shown=paginate(list,args.page,8);
  const missing=paginate(gaps,args.gaps,8);
  const active=args.article?list.find(a=>a.number===args.article):undefined;
  const focus=active?.list??(args.gap?rows.filter(r=>withoutLink(r)&&gapKey(r)===args.gap):[]);
  const cases=paginate(focus.filter(r=>args.outcome==='all'||(args.outcome==='repeat'?r.repeats:
    args.outcome==='pending'?r.pending:r.mature&&r.reopened)),args.cases,10);
  const metrics=active?await articleMetrics(ctx,{articleIds:[byNumber.get(active.number)!.id],periodDays:30}):new Map<string,ArticleMetrics>();
  const translationGaps=articles.flatMap(({number,list})=>{
    const a=byNumber.get(number)!;
    return [...new Set(list.map(r=>r.language))].flatMap(lang=>{
      const state=a.languages[lang as keyof typeof a.languages]??'noCopy';
      if(state==='ready')return [];
      const cases=list.filter(r=>r.language===lang);
      return [{number,title:a.title,locale:a.locale,language:lang,state,stats:repeatTotals(cases)}];
    });
  }).sort((x,y)=>y.stats.repeated-x.stats.repeated||y.stats.eligible-x.stats.eligible);
  function articleRow({number,stats,list:uses}:typeof articles[number]) {
    const {id,title,locale,languages}=byNumber.get(number)!;
    const absent=uses.filter(r=>!languages[r.language as keyof typeof languages]).length;
    const signals=uses.flatMap(r=>r.links.find(a=>a.number===number)!.channels);
    return {number,stats,title,locale,languages,absent,metrics:metrics.get(id),
      channels:{staff:signals.filter(c=>c==='staff').length,opened:signals.filter(c=>c==='opened').length,tez:signals.filter(c=>c==='tez').length}};
  }
  // При разборе статьи не включаем в сравнение обращения с другими статьями вместо неё.
  const detail=focus.length?{
    comparison:active?compareKnowledge([...focus,...rows.filter(withoutLink)]):null,
    article:active?articleRow(active):null,stats:repeatTotals(focus),language:focus[0]!.language,module:focus[0]!.module,
    ...cases,items:cases.items.map(r=>({number:r.number,language:r.language,module:r.module,tez:r.tez,
      channels:r.links.find(a=>a.number===args.article)?.channels??[],following:r.following,reopened:r.mature&&r.reopened,
      state:!r.mature?'fresh':!r.trusted?'unknown':r.expired?'expired':r.repeats?'repeat':r.pending?'pending':'clear'})),
  }:null;
  return {args,modules,names,all,linked,without,unverified,compare,detail,
    translationGaps:translationGaps.slice(0,8),articles:shown.items.map(articleRow),pagination:{page:shown.page,pages:shown.pages,total:shown.total},
    gaps:{...missing,items:missing.items.map(({key,module,language,stats})=>({key,module,language,stats}))}};
}
