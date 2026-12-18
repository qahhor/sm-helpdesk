import { CheckCircle2, CircleDashed, CircleHelp, TriangleAlert } from 'lucide-react';
import type { Quality } from '@/modules/hdk/api/review-policy';
import { cn } from '@/ui/cn';

export type CheckText = Record<string,string>;
const secondary='text-sm text-secondary-foreground';
export function ExampleState({quality,t}:{quality:Quality|undefined;t:CheckText}) {
  const state=quality?.state??'legacy';
  const Icon=state==='invalid'?TriangleAlert:state==='valid'?CheckCircle2:state==='partial'?CircleHelp:CircleDashed;
  return <span className={cn('inline-flex items-center gap-1.5 text-sm font-medium',
    state==='invalid'?'text-destructive':state==='valid'?'text-success':state==='partial'?'text-foreground':'text-secondary-foreground')}>
    <Icon className="size-4 shrink-0" aria-hidden/>{t[state]}
  </span>;
}

export function ExampleDetails({quality:q,t,article=false}:{quality:Quality|undefined;t:CheckText;article?:boolean}) {
  if (!q) return <p className={secondary}>{t.legacyNote}</p>;
  return <div className="grid min-w-0 gap-2 text-sm">
    {q.state==='missing'?<p className={secondary}>{article?t.noArticleExamples:t.noExamples}</p>:
      <dl className="flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
        {(['passed','failed','unknown','missing'] as const).map(k=>q[k]>0&&
          <div className="inline-flex items-baseline gap-1.5" key={k}>
            <dt className={secondary}>{t[k==='missing'?'omitted':k]}</dt><dd className="font-semibold">{q[k]}</dd>
          </div>)}
      </dl>}
    {q.issues.length>0&&<ol className="min-w-0 divide-y divide-border rounded-control border border-border bg-card-soft px-3">
      {q.issues.map((f,i)=><li key={i} className="grid min-w-0 gap-1 py-3">
        <span className="text-xs text-secondary-foreground wrap-anywhere">
          {t[f.at]}{f.status&&' '+f.status}{f.media&&' · '+f.media} · {t.sample} {f.index}
        </span>
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
          <code className="font-semibold wrap-anywhere">{f.path}</code>
          {f.actual&&f.expected?<span>
            {t.actual} <code className="rounded-control bg-destructive-bg px-1.5 font-semibold text-destructive-on-bg">{f.actual}</code>
            <span aria-hidden> → </span>
            {t.expected?.toLowerCase()} <code className="font-semibold">{f.expected}</code>
          </span>:<span>{t['issue_'+f.code]}</span>}
        </div>
      </li>)}
    </ol>}
    {q.truncated&&<p className={secondary}>{t.truncated}</p>}
    {q.gaps.length>0&&<div className="grid gap-1">
      <strong>{t.gaps}</strong>
      <ul className="list-disc space-y-1 ps-5 text-secondary-foreground">
        {q.gaps.map(g=><li key={g}>{t['gap_'+g]}</li>)}
      </ul>
    </div>}
  </div>;
}
