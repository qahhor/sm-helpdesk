'use client';

import { useId, useState, useTransition, type ReactNode } from 'react';
import { Download, SlidersHorizontal } from 'lucide-react';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { exportReport } from './actions';

function ExportReport({
  dirty,
  filters,
  label,
  error,
}: {
  filters: Filters;
  dirty: boolean;
  label: string;
  error: string;
}) {
  const [pending, start] = useTransition();
  const [failed, setFailed] = useState(false);
  return (
    <>
      <Button
        variant="secondary" size="small" aria-busy={pending}
        type="button"
        disabled={pending || dirty}
        onClick={() =>
          start(async () => {
            setFailed(false);
            try {
              const csv = await exportReport(filters);
              const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
              const link = document.createElement('a');
              link.href = url;
              link.download = 'cc1-' + filters.from + '-' + filters.to + '.csv';
              link.click();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
            } catch {
              setFailed(true);
            }
          })
        }
      >
        <Download className="size-4" aria-hidden/>{label}
      </Button>
      {failed && <Alert tone="danger">{error}</Alert>}
    </>
  );
}

type Filters = {from:string; to:string; orgId?:string; ownerId?:string; campaignId?:string};

export function ReportToolbar({filters,valid,quick,reset,children,download,error,label,apply}: {
  filters:Filters; valid:boolean; quick:ReactNode; reset:ReactNode; children:ReactNode;
  download:string; error:string; label:string; apply:string;
}) {
  const [open,setOpen] = useState(!valid);
  const [dirty,setDirty] = useState(false);
  const id = useId();
  return <>
    <div className="flex flex-wrap items-center justify-between gap-2">
      {quick}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="small" variant="secondary" className="@3xl:hidden" aria-expanded={open} aria-controls={id} onClick={()=>setOpen(!open)}>
          <SlidersHorizontal aria-hidden className="size-4"/>{label}
        </Button>
        {reset}
        {valid && <ExportReport filters={filters} label={download} error={error} dirty={dirty}/>}
      </div>
    </div>
    <form id={id} onChange={e=>{
      const form = new FormData(e.currentTarget);
      setDirty((['from','to','orgId','ownerId','campaignId'] as const).some(k=>form.get(k)!==(filters[k]??'')));
    }} className={(open?'grid ':'hidden @3xl:grid ')+'min-w-0 items-end gap-2 @sm:grid-cols-2 @3xl:grid-cols-3 @5xl:grid-cols-6'}>
      {children}
    </form>
    {dirty && <p role="status" className="text-xs text-label-orange-fg">{apply}</p>}
  </>;
}
