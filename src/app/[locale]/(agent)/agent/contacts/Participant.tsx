'use client';

import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { searchRows } from '@/lib/search';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { useTypedBeforeHydration } from '@/ui/typed-early';
import { findParticipants } from './actions';

type Labels = Record<'search' | 'choose' | 'without' | 'person' | 'empty' | 'loading' | 'failed' | 'load' | 'retry', string>;
type Row = { id: string; name: string };

// Не запрашиваем списки участников для каждой строки при загрузке очереди.
export function ParticipantSection({ title, children }: { title: string; children: ReactNode }) {
  const [loaded, setLoaded] = useState(false);
  return (
    <details onToggle={e => { if (e.currentTarget.open) setLoaded(true); }}>
      <summary className="min-h-control-small cursor-pointer font-medium text-link">{title}</summary>
      {loaded && children}
    </details>
  );
}

export function Participant({ orgId, labels, optional = false }: { orgId: string; labels: Labels; optional?: boolean }) {
  const [query,setQuery] = useState('');
  const [after,setAfter] = useState<string>();
  const [items,setItems] = useState<Row[]>([]);
  const [next,setNext] = useState<string | null>(null);
  const [retry,setRetry] = useState(0);
  const [state,setState] = useState<'loading' | 'failed' | 'ready'>('loading');

  useEffect(() => {
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const page = await findParticipants(orgId, query, after);
        if (!active) return;
        if (!page) { setState('failed'); return; }
        setItems(old => after ? [...old, ...page.rows] : page.rows);
        setNext(page.next);
        setState('ready');
      } catch {
        if (active) setState('failed');
      }
    }, query && !after ? 250 : 0);
    return () => { active = false; clearTimeout(timer); };
  }, [orgId,query,after,retry]);

  return (
    <div className="grid min-w-0 gap-2" aria-busy={state === 'loading'}>
      <div className="grid min-w-0 items-end gap-3 tablet:grid-cols-2">
        <Label className="grid min-w-0 gap-1">
          {labels.search}
          <Input name="personSearch" type="search" maxLength={100} value={query}
            onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }}
            onChange={event => {
              setQuery(event.target.value);
              setItems([]);
              setNext(null);
              setAfter(undefined);
              setState('loading');
            }} />
        </Label>
        <Label className="grid min-w-0 gap-1">
          {labels.person}
          <Select hasOwnSearch name="personId" required={!optional} defaultValue="" key={query}>
            <option value="">{optional ? labels.without : labels.choose}</option>
            {items.map(row => <option key={row.id} value={row.id}>{row.name} · {row.id.slice(-6)}</option>)}
          </Select>
        </Label>
      </div>
      {state === 'failed' ? (
        <Alert tone="danger">{labels.failed} <Button variant="secondary" onClick={() => {
          setState('loading'); setRetry(count => count + 1);
        }}>{labels.retry}</Button></Alert>
      ) : (
        <span role="status" className="text-sm text-secondary-foreground">
          {state === 'loading' ? labels.loading : !items.length ? labels.empty : null}
        </span>
      )}
      {next && state === 'ready' && <Button variant="secondary" className="justify-self-start" onClick={() => {
        setState('loading'); setAfter(next);
      }}>{labels.load}</Button>}
    </div>
  );
}

export function TaskRecipient({ orgs, initial, title, labels, organization }: {
  orgs: readonly (readonly [string,string])[]; initial?: string; title: string; labels: Labels;
  organization: Record<'search' | 'org' | 'choose' | 'empty',string>;
}) {
  const [orgId,setOrgId] = useState(initial ?? '');
  const [query,setQuery] = useState('');
  const search = useRef<HTMLInputElement>(null);
  useTypedBeforeHydration(search,true,setQuery);
  const visible = query.trim() ? searchRows(orgs, query, ([, name]) => name, 'name') : orgs;
  const current = visible.some(([id]) => id === orgId) ? orgId : '';
  return (
    <>
      <div className="grid min-w-0 items-end gap-3 tablet:grid-cols-2">
        <Label className="grid min-w-0 gap-1">{organization.search}
          <span className="relative">
            <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input ref={search} className="ps-9" type="search" value={query} maxLength={100}
              onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }}
              onChange={event => { setQuery(event.target.value); setOrgId(''); }} />
          </span>
        </Label>
        <Label className="grid min-w-0 gap-1">{organization.org}
          <Select hasOwnSearch name="orgId" required value={current} onChange={event => setOrgId(event.target.value)}>
            <option value="">{visible.length ? organization.choose : organization.empty}</option>
            {visible.map(([id,name]) => <option key={id} value={id}>{name} · {id.slice(-6)}</option>)}
          </Select>
        </Label>
      </div>
      {current && <ParticipantSection key={current} title={title}>
        <Participant orgId={current} labels={labels} optional />
      </ParticipantSection>}
    </>
  );
}
