import { median } from './metrics-util';
import type { AiHandoffReason, AiState } from './pref';

type Proof = { linked: boolean; flagged: boolean; reason: string | null; result: string | null };
export type TezTicket = {
  number: string; module: string | null; language: string; source: string;
  state: Exclude<AiState,'none'>; reason: AiHandoffReason | null; settled: boolean;
  human: number; after: number; wait: number | null; waiting: number | null; score: number | null;
  feedback: string[]; reopened: boolean; clarified: boolean; answers: Proof[];
  peerGroup: number; peers: number; peerReplies: number;
};

// Передача по правилам, запрос клиента и отсутствие решения требуют разных действий.
const classes = {
  p1:'required', restricted_topic:'required', customer_request:'request',
  no_solution:'knowledge', low_confidence:'knowledge',
  not_helped:'dialog', reply_limit:'dialog',
  ai_failure:'service', ai_disabled:'service', ai_limit:'service',
  no_text:'input', language:'input', known_problem:'incident', outage:'incident', staff_replied:'takeover',
} as const satisfies Record<AiHandoffReason,string>;
export const classifyHandoff = (reason:AiHandoffReason) => classes[reason];

export const tezFocus = [
  'handled','solved','passed','active','answered','clarified','unanswered','helped','notHelped','requested','reopened',
  'low','flagged','unreviewed','unlinked','reviewed','waiting','responded','silent','worked','matched','unknownTime',
] as const;
type Focus = typeof tezFocus[number];
export function matchesTez(t:TezTicket, focus:Focus) {
  switch(focus) {
    case 'handled': return true;
    case 'solved': return t.state==='resolved_by_ai';
    case 'passed': return t.state==='handed_off';
    case 'active': return t.state==='active';
    case 'answered': return t.answers.length>0;
    case 'clarified': return t.clarified;
    case 'unanswered': return !t.answers.length&&!t.clarified;
    case 'helped': return t.feedback.includes('helped');
    case 'notHelped': return t.feedback.includes('not_helped');
    case 'requested': return t.feedback.includes('need_staff');
    case 'reopened': return t.reopened;
    case 'low': return t.state==='resolved_by_ai'&&t.score!==null&&t.score<4;
    case 'flagged': return t.answers.some(a=>a.flagged);
    case 'unreviewed': return t.answers.some(a=>a.flagged&&!a.result);
    case 'unlinked': return t.answers.some(a=>!a.linked);
    case 'reviewed': return t.answers.some(a=>a.result);
    case 'waiting': return t.waiting!==null;
    case 'responded': return t.wait!==null;
    case 'silent': return t.state==='resolved_by_ai'&&t.settled&&!t.human;
    case 'worked': return t.human>0;
    case 'matched': return t.settled&&t.peers>0;
    case 'unknownTime': return t.state==='handed_off'&&t.reason!=='staff_replied'&&t.waiting===null&&t.wait===null;
  }
}

function counts(keys:(string|null)[]) {
  const totals = new Map<string,number>();
  for (const key of keys) if (key) totals.set(key,(totals.get(key)??0)+1);
  return [...totals].map(([key,count])=>({key,count})).sort((a,b)=>b.count-a.count||a.key.localeCompare(b.key));
}

function reaction(rows:TezTicket[]) {
  const times = rows.flatMap(r=>r.wait===null?[]:[r.wait]);
  const waiting = rows.flatMap(r=>r.waiting===null?[]:[r.waiting]);
  return {
    wait:median(times), responded:times.length, waiting:waiting.length,
    longest:waiting.length?Math.max(...waiting):null,
    after:rows.reduce((n,t)=>n+t.after,0),
  };
}

export function summarizeTez(rows:TezTicket[]) {
  const count = (focus:Focus) => rows.filter(r=>matchesTez(r,focus)).length;
  const answers = rows.flatMap(t=>t.answers);
  const linked = answers.filter(a=>a.linked);
  const flagged = linked.filter(a=>a.flagged);
  const rated = rows.filter(r=>r.state==='resolved_by_ai'&&r.score!==null);
  const reasons = new Map<AiHandoffReason|'other',TezTicket[]>();
  for(const r of rows) {
    if(r.state!=='handed_off')continue;
    const key=r.reason??'other';
    const group=reasons.get(key)??[];
    group.push(r);
    reasons.set(key,group);
  }
  const matched=rows.filter(r=>matchesTez(r,'matched'));
  // Одна группа без Теза может служить основанием для нескольких решений. Её размер учитываем один раз.
  const controls=new Map(matched.map(t=>[t.peerGroup,t.peers]));
  return {
    handled:rows.length, solved:count('solved'), passed:count('passed'), active:count('active'),
    answered:count('answered'), clarified:count('clarified'), unanswered:count('unanswered'),
    helped:count('helped'), notHelped:count('notHelped'), requested:count('requested'), reopened:count('reopened'),
    rated:rated.length, positive:rated.filter(r=>r.score!>=4).length, low:count('low'),
    answers:answers.length, linked:linked.length, flagged:flagged.length,
    reviewed:linked.filter(a=>a.result).length, unreviewed:flagged.filter(a=>!a.result).length,
    flags:counts(flagged.map(a=>a.reason)), reviews:counts(linked.map(a=>a.result)),
    ...reaction(rows), silent:count('silent'), worked:count('worked'), unknownTime:count('unknownTime'),
    human:rows.reduce((n,r)=>n+r.human,0),
    reasons:[...reasons].map(([key,list])=>({
      key, category:key==='other'?'other':classifyHandoff(key), count:list.length,
      answered:list.filter(t=>t.answers.length).length,...reaction(list),
    })).sort((a,b)=>b.count-a.count||b.waiting-a.waiting||a.key.localeCompare(b.key)),
    // Каждое сопоставленное обращение получает среднее группы без Теза. Округляем только при показе.
    comparison:{
      settled:rows.filter(r=>r.settled).length, matched:matched.length,
      controls:[...controls.values()].reduce((n,value)=>n+value,0),
      observed:matched.reduce((n,r)=>n+r.human,0),
      expected:matched.length?matched.reduce((n,r)=>n+r.peerReplies/r.peers,0):null,
    },
  };
}
