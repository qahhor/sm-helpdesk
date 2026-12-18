'use client';

import { useActionState } from 'react';
import { Link } from '@/i18n/navigation';
import { Alert } from '@/ui/components/alert';
import { Input } from '@/ui/components/input';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { verifyExamples } from '../review-actions';
import { ExampleDetails, ExampleState, type CheckText } from './ExampleDetails';

type Result=Awaited<ReturnType<typeof verifyExamples>>|null;

export function PublishedExamples({id,locale,t,legacy}:{id:string;locale:string;t:CheckText;legacy:boolean}) {
  const [state,action,pending]=useActionState((_:Result,form:FormData)=>verifyExamples(form),null);
  const rows=state && typeof state!=='string'?state.items:[];
  const linked=rows.filter(r=>r.number!==null);
  return <details data-api-articles className="min-w-0 border-t border-border pt-2 text-sm">
    <summary className="cursor-pointer py-2 font-medium text-link hover:underline">{t.articles} · {locale.toUpperCase()}</summary>
    <div className="grid min-w-0 gap-3 pb-2">
      <p className="text-secondary-foreground">{t.articlesHint}</p>
      <p className="text-secondary-foreground">{t.articleRule} <code>POST /orders</code> · <code>201 application/json</code></p>
      <form action={action} className="flex min-w-0 flex-wrap items-end gap-2">
        <input type="hidden" name="id" value={id}/><input type="hidden" name="locale" value={locale}/>
        <label className="grid min-w-0 grow gap-1">{t.file} · 900 KB
          <Input className="cursor-pointer overflow-hidden text-ellipsis px-2 py-1.5 text-sm file:me-3 file:cursor-pointer file:rounded-control file:bg-selected file:px-3 file:py-1.5 file:font-medium file:text-selected-foreground" type="file" name="source" required accept=".yaml,.yml,.json"/>
        </label>
        <SubmitButton variant="secondary" disabled={pending}>{pending?t.busy:t.run}</SubmitButton>
      </form>
      {!pending&&typeof state==='string'&&<Alert tone="danger">{t[state]}</Alert>}
      {!pending&&rows.length>0&&<>
        <div role="status" className="grid gap-1 border-t border-border pt-3">
          <h4 className="font-semibold">{t.snapshot}</h4>
          <span className="tabular-nums">{t.articleCount} · {linked.length} / {rows.length}</span>
          {!linked.length&&<p className="text-secondary-foreground">{t.noLinks}</p>}
        </div>
        {rows.filter(r=>legacy||r.number!==null).map(r=><div key={r.key} className="grid min-w-0 gap-2 rounded-control border border-border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <code className="font-semibold wrap-anywhere">{r.key}</code>
            {r.number!==null&&<Link className="text-link hover:underline" href={`/agent/solutions/${r.number}?locale=${locale}`}>{t.article} №{r.number}</Link>}
          </div>
          {legacy&&<><p>{t.contract} · <ExampleState quality={r.quality} t={t}/></p><ExampleDetails quality={r.quality} t={t}/></>}
          {r.article?<><ExampleState quality={r.article} t={t}/><ExampleDetails quality={r.article} t={t} article/></>:
            r.number!==null&&<p>{t.oversize}</p>}
        </div>)}
      </>}
    </div>
  </details>;
}
