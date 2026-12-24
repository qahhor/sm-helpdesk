import type { contactReport } from '@/modules/hdt/api/contact-report';

export type ReportData = Awaited<ReturnType<typeof contactReport>>;
export const reportRoot = '/agent/contacts?view=report';
export const fields = ['from','to','orgId','ownerId','campaignId'] as const;
export const panels = ['team','campaigns','history','records'] as const;
export const records = ['tasks','calls','reviews','promises','checks','exceptions'] as const;

type Lookup = (key:string)=>string | null | undefined;
export function reportParams(get:Lookup) {
  const params = new URLSearchParams({view:'report'});
  for (const key of [...fields,'panel','rows','sort','skip']) {
    const value = get(key);
    if (value) params.set(key,value.slice(0,100));
  }
  return params;
}

export function reportLink(params:URLSearchParams, patch:Record<string,string>) {
  const next = new URLSearchParams(params);
  next.delete('skip');
  for (const [k,v] of Object.entries(patch)) {
    if (v) next.set(k,v);
    else next.delete(k);
  }
  return '/agent/contacts?'+next.toString();
}

const day = 86400000;
export function reportPeriods(now:Date) {
  const today = new Date(+now + 5*3600000);
  const date = (ago:number) => new Date(+today - ago*day).toISOString().slice(0,10);
  const to = date(0);
  return {
    today:{from:to,to},
    week:{from:date(6),to},
    month:{from:date(29),to},
    calendar:{from:to.slice(0,8)+'01',to:new Date(Date.UTC(today.getUTCFullYear(),today.getUTCMonth()+1,0)).toISOString().slice(0,10)},
  };
}

// Сопоставляем только попытки с одинаковой датой начала по Ташкенту. Пустые интервалы не теряем.
export function callBuckets(from:string,to:string,calls:ReadonlyArray<{at:Date;reached:boolean}>) {
  const start = Date.parse(from+'T00:00:00+05:00');
  const days = Math.round((Date.parse(to+'T00:00:00+05:00')-start)/day)+1;
  const step = days <= 14 ? 1 : days <= 91 ? 7 : 31;
  const date = (i:number)=>new Date(start+i*day+5*3600000).toISOString().slice(0,10);
  const buckets = Array.from({length:Math.ceil(days/step)},(_,i)=>({
    from:date(i*step),to:date(Math.min(days,(i+1)*step)-1),total:0,reached:0,
  }));
  for(const call of calls){
    const n = Math.floor((+call.at-start)/day);
    const bucket = buckets[Math.floor(n/step)];
    if (bucket && n < days) {
      bucket.total++;
      if(call.reached) bucket.reached++;
    }
  }
  return buckets;
}
