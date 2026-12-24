'use client';

import { useState } from 'react';
import { Search, X } from 'lucide-react';
import { Button } from '@/ui/components/button';
import { Input } from '@/ui/components/input';
import { Table, THead, Tr, Th, Td } from '@/ui/components/DataTable';
import { RowsLimit } from '@/ui/components/RowsLimit';
import { MetricBar } from '../_view/MetricBar';
import { staffSelection, staffGroups } from '../dashboard';

type Column = (typeof staffGroups)[keyof typeof staffGroups][number];
type Group = keyof typeof staffGroups | 'all';
type Row = {id:string; name:string; role:string; fields:Record<Column,{value:string; percent?:number|null; hint?:string}>};

export function StaffTable({rows, labels, showWorkdays}:{
  rows:Row[]; labels:Record<string,string>; showWorkdays:boolean;
}) {
  const [query,find] = useState('');
  const [group,select] = useState<Group>('activity');
  const keys = group==='all' ? [...new Set(Object.values(staffGroups).flat())] : staffGroups[group];
  const columns = keys.filter(k=>k!=='workdays' || showWorkdays);
  const list = rows.filter(item=>staffSelection(item.name,query));
  return <>
    <div className="grid min-w-0 gap-3 border-y border-border p-3">
      {rows.length>1 && <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative w-full min-w-0 max-w-sm">
          <Search aria-hidden className="absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"/>
          <Input type="search" className="px-9 [&::-webkit-search-cancel-button]:appearance-none" aria-label={labels.find}
            placeholder={labels.person} value={query} onChange={e=>find(e.currentTarget.value)} maxLength={120}/>
          {query && <Button type="button" size="icon" variant="ghost" aria-label={labels.reset} onClick={e=>{
            find('');
            e.currentTarget.parentElement?.querySelector('input')?.focus();
          }} className="absolute end-0 top-1/2 -translate-y-1/2"><X aria-hidden className="size-4"/></Button>}
        </div>
        <span className="text-xs text-muted-foreground" role="status">{labels.matches} · {list.length} / {rows.length}</span>
      </div>}
      <div className="flex flex-wrap gap-1">
        {(['activity','timely','quality','all'] as const).map(key=>
          <Button key={key} size="small" variant="ghost" aria-pressed={group===key} onClick={()=>select(key)}
            className="aria-pressed:bg-selected aria-pressed:text-selected-foreground">{labels[key]}</Button>)}
      </div>
    </div>
    {!list.length ? <p className="p-4 text-sm text-muted-foreground">{labels.noMatches}</p> :
      <div className="min-w-0 overflow-x-auto" tabIndex={0} role="region" aria-label={labels[group]}>
        <Table className="max-w-full">
          <THead className="hidden @2xl:table-header-group">
            <Tr>
              <Th className="sticky start-0 bg-card-soft">{labels.staff}</Th>
              {columns.map(col=><Th key={col} className="whitespace-normal" numeric>{labels[col]}</Th>)}
            </Tr>
          </THead>
          <RowsLimit key={query} showAll={labels.whole}>
            {list.map(item=><Tr key={item.id} data-staff-kpi={item.id} className="grid grid-cols-2 gap-y-2 py-3 @2xl:table-row">
              <Th scope="row" className="col-span-full h-auto bg-card py-2 text-sm whitespace-normal wrap-anywhere @2xl:sticky @2xl:start-0 @2xl:min-w-36">
                {item.name}
                {item.role && <span className="block text-xs font-normal text-muted-foreground">{item.role}</span>}
              </Th>
              {columns.map(col=>{
                const field=item.fields[col];
                return <Td key={col} className="h-auto min-w-0 py-2 whitespace-normal tabular-nums @2xl:text-end">
                  <span className="mb-1 block text-xs text-muted-foreground @2xl:hidden">{labels[col]}</span>
                  <span>{field.value}</span>
                  {field.hint && <span className="block text-xs text-muted-foreground">{field.hint}</span>}
                  {field.percent!=null && <div className="mt-1 min-w-16">
                    <MetricBar percent={field.percent} tone={col==='firstResponseSla'?'primary':'teal'}/>
                  </div>}
                </Td>;
              })}
            </Tr>)}
          </RowsLimit>
        </Table>
      </div>}
  </>;
}
