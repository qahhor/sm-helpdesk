'use client';

import { ArrowUpRight, Link2, Plus, Search, Unlink, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link } from '@/i18n/navigation';
import { ticketPath } from '@/lib/ticket-ref';
import { PRODUCT_VERSION_PATTERN } from '@/modules/hdk/api/constants';
import type { ReleaseWork } from '@/modules/hdk/api/release-work';
import { ticketStatusTone } from '@/ui/ticket-status';
import { Button } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { SectionTitle } from '@/ui/components/typography';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { lookupReleaseWork } from './actions';
import type { ReleaseEditorLabels } from './ReleaseForm';

export type WorkLabels = Record<keyof ReleaseWork, Record<string, string>>;
type WorkRow = ReleaseWork[keyof ReleaseWork][number];
const taskTone = { todo:'gray', in_progress:'blue', done:'green', cancelled:'orange' } as const;

export function ReleaseWorkPanel({ value, version, readOnly, labels: t, status, onChange }: {
  value: ReleaseWork; version: string; readOnly: boolean; labels: ReleaseEditorLabels['desk']; status: WorkLabels;
  onChange: (work: ReleaseWork) => void;
}) {
  const [q,setQ] = useState('');
  const [result,setResult] = useState<{ text:string; work:ReleaseWork } | null>(null);
  const [pending,setPending] = useState(false);
  const [failed,setFailed] = useState(false);
  const seq = useRef(0);
  const count = value.tasks.length + value.tickets.length;
  function clear() {
    seq.current++;
    setPending(false);
    setResult(null);
    setFailed(false);
  }
  async function find(input: { q:string } | { taskId:string } | { version:string }, text:string) {
    clear();
    const current = seq.current;
    setPending(true);
    try {
      const work = await lookupReleaseWork(input);
      if (current === seq.current) setResult({ text, work });
    } catch {
      if (current === seq.current) setFailed(true);
    } finally {
      if (current === seq.current) setPending(false);
    }
  }
  function link(row: WorkRow, add:boolean) {
    if ('number' in row) onChange({ ...value, tickets:add ? [...value.tickets,row] : value.tickets.filter(item => item.id !== row.id) });
    else onChange({ ...value, tasks:add ? [...value.tasks,row] : value.tasks.filter(item => item.id !== row.id) });
  }
  function render(row: WorkRow, chosen:boolean) {
    const ticket = 'number' in row;
    const href = ticket ? ticketPath(row.number) : '/agent/dev-tasks?task=' + row.id;
    const full = (ticket ? value.tickets : value.tasks).length >= 100;
    const linked = (ticket ? value.tickets : value.tasks).some(item => item.id === row.id);
    const action = chosen ? t.unlink : t.link;
    return <li key={row.id} className="flex min-w-0 items-start gap-2 py-2 text-sm" data-linked-ref={chosen ? row.ref : undefined} data-source-ref={!chosen ? row.ref : undefined}>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <Link href={href} target="_blank" rel="noopener" className="inline-flex min-h-8 min-w-0 items-center gap-1 font-semibold text-link hover:underline">
            <span className="wrap-anywhere">{row.ref}</span><ArrowUpRight aria-hidden className="size-3.5 shrink-0" />
          </Link>
          {ticket ? <StatusLabel tone={ticketStatusTone(row.status)}>{status.tickets[row.status]}</StatusLabel>
            : <StatusLabel tone={taskTone[row.status]}>{status.tasks[row.status]}</StatusLabel>}
          {!ticket && row.version && <span className="text-xs wrap-anywhere text-secondary-foreground">{row.version}</span>}
        </div>
        {row.title && <span className="wrap-anywhere">{row.title}</span>}
        {chosen && !ticket && !readOnly && <Button type="button" size="small" variant="ghost" className="self-start px-0 text-link" onClick={() => find({taskId:row.id}, t.related + ' ' + row.ref)}>{t.related}</Button>}
      </div>
      {!readOnly && (chosen || !linked ? <Button type="button" aria-label={action + ' ' + row.ref} title={action} size="small" variant={chosen ? 'ghost' : 'secondary'}
        disabled={!chosen && full} className="shrink-0 px-2" onClick={() => link(row,!chosen)}>
        {chosen ? <Unlink aria-hidden className="size-4" /> : <Plus aria-hidden className="size-4" />}
      </Button> : <span className="pt-2 text-xs text-secondary-foreground">{t.added}</span>)}
    </li>;
  }
  return <Card className="flex min-w-0 flex-col gap-3 p-4" data-release-work="">
    <SectionTitle size="sub" className="flex items-center gap-2"><Link2 aria-hidden className="size-4" />{t.links}<span className="text-secondary-foreground">{count}</span></SectionTitle>
    <p className="text-sm text-secondary-foreground">{t.private}</p>
    {!readOnly && <>
      <div className="flex min-w-0 items-center gap-2">
        <Input type="search" aria-label={t.workSearch} placeholder={t.workSearch} autoComplete="off" value={q} maxLength={120}
          className="min-w-0 flex-1" onChange={e=>{ clear(); setQ(e.target.value); }}
          onKeyDown={e=>{if(e.key==='Enter' && !e.nativeEvent.isComposing){e.preventDefault();if(q.trim())void find({q},q);}}} />
        <Button type="button" variant="secondary" aria-label={t.find} disabled={!q.trim() || pending} className="h-field px-3" onClick={()=>find({q},q)}><Search className="size-4" aria-hidden /></Button>
      </div>
      {PRODUCT_VERSION_PATTERN.test(version.trim()) && <Button type="button" variant="secondary" size="small" className="self-start" disabled={pending} onClick={()=>find({version},t.byVersion + ' ' + version)}>{t.byVersion} {version}</Button>}
      <div aria-live="polite" className="empty:hidden">
        {failed && <p role="alert" className="text-sm text-destructive-on-bg">{t.unavailable}</p>}
        {pending && <p className="text-sm">{t.loading}</p>}
        {result && <div className="rounded-control bg-card-soft p-3">
          <div className="flex items-center justify-between gap-1"><span className="min-w-0 text-sm font-semibold wrap-anywhere">{result.text}</span>
            <Button type="button" size="small" variant="ghost" className="px-2" onClick={clear} aria-label={t.close}><X aria-hidden className="size-4" /></Button></div>
          {result.work.tasks.length + result.work.tickets.length === 0 ? <p className="text-sm text-secondary-foreground">{t.noWork}</p>
            : <ul className="max-h-80 divide-y divide-border overflow-y-auto overscroll-contain">{[...result.work.tasks,...result.work.tickets].map(item=>render(item,false))}</ul>}
        </div>}
      </div>
      {(value.tasks.length >= 100 || value.tickets.length >= 100) && <p className="text-xs">{t.limit}</p>}
    </>}
    {!count && <p className="text-sm text-secondary-foreground">{t.noLinks}</p>}
    {(['tasks','tickets'] as const).map(key => value[key].length > 0 && <section key={key} className="border-t border-border pt-3">
      <SectionTitle as="h3" size="sub">{t[key]} ({value[key].length})</SectionTitle>
      <ul className="divide-y divide-border">{value[key].map(row => render(row,true))}</ul>
    </section>)}
  </Card>;
}
