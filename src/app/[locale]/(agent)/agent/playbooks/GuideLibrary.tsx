'use client';

import { ArrowRight, BookOpen, ChevronRight, ExternalLink, FileText, ListChecks, Search, UserRound, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from '@/i18n/navigation';
import { Button } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { Select } from '@/ui/components/select';
import { SectionTitle } from '@/ui/components/typography';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { Checklist, MatchText, type CheckLabels } from './Checklist';
import { findGuides, guideAnchor, type Guide } from './catalog';

export type GuideLabels = CheckLabels & {
  search: string;
  hint: string;
  allModules: string;
  allTypes: string;
  module: string;
  type: string;
  resetFilters: string;
  found: string;
  pick: string;
  empty: string;
  refine: string;
  book: string;
  article: string;
  open: string;
  review: string;
  noSteps: string;
  waiting: string;
  fallback: string;
  local: string;
  steps: string;
};

export function GuideLibrary({ guides, labels: t }: { guides: Guide[]; labels: GuideLabels }) {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState('');
  const [type, setType] = useState('');
  const [selection, setSelection] = useState('');
  const [checks, setChecks] = useState<Record<string, number[]>>({});
  const input = useRef<HTMLInputElement>(null);
  const reader = useRef<HTMLElement>(null);

  // Отчёт о содержимом открывает старые ссылки #playbook-... . Смена фильтров не записывает текст поиска в URL.
  useEffect(() => {
    function follow() {
      const hash = window.location.hash.slice(1);
      const id = guides.find((row) => row.id === hash || guideAnchor(row.moduleId, row.type) === hash)?.id ?? '';
      if (hash && !id) return;
      setSelection(id);
      setScope('');
      setType('');
      setQuery('');
      if (id) requestAnimationFrame(() => reader.current?.scrollIntoView({ block: 'nearest' }));
    }
    if (window.location.hash) follow();
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, [guides]);

  const filtered = findGuides(guides, query, scope, type);
  const selected = filtered.find((guide) => guide.id === selection) ?? filtered[0];
  const modules = new Map(guides.map((guide) => [guide.moduleId ?? 'general', guide.name]));
  const types = new Map(guides.map((guide) => [guide.type, guide.typeName]));
  const active = Boolean(query || type || scope);
  const reset = () => {
    setQuery('');
    setScope('');
    setType('');
    input.current?.focus();
  };
  const choose = (id: string) => {
    setSelection(id);
    if (window.location.hash !== '#' + id) window.history.pushState(null, '', '#' + id);
  };
  const regulation = selected?.article;
  const source = selected?.published ? t.article : t.book;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Card className="p-4">
        <div role="search" aria-label={t.search} className="grid min-w-0 gap-3 tablet:grid-cols-2 laptop:grid-cols-4">
          <div className="flex min-w-0 flex-col gap-1 tablet:col-span-2">
            <Label htmlFor="guide-query">{t.search}</Label>
            <div className="relative">
              <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input type="search" id="guide-query" className="ps-9" maxLength={120} ref={input}
                value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t.hint}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && selected) {
                    choose(selected.id);
                    reader.current?.focus();
                  }
                }} />
            </div>
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor="guide-scope">{t.module}</Label>
            <Select id="guide-scope" value={scope} onChange={(event) => setScope(event.target.value)}>
              <option value="">{t.allModules}</option>
              {[...modules].map(([id, text]) => <option value={id} key={id}>{text}</option>)}
            </Select>
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor="guide-type">{t.type}</Label>
            <Select id="guide-type" value={type} onChange={(event) => setType(event.target.value)}>
              <option value="">{t.allTypes}</option>
              {[...types].map(([id, text]) => <option value={id} key={id}>{text}</option>)}
            </Select>
          </div>
        </div>
      </Card>
      <div className="grid min-w-0 items-start gap-4 laptop:grid-cols-3">
        <Card className="flex min-w-0 flex-col gap-2 p-3">
          <div className="flex min-h-control-small flex-wrap items-center justify-between gap-1 px-1">
            <span role="status" className="text-sm font-semibold tabular-nums">{t.found} · {filtered.length} / {guides.length}</span>
            {active && <Button size="small" variant="ghost" className="px-1 text-link" onClick={reset}><X className="size-4" aria-hidden />{t.resetFilters}</Button>}
          </div>
          {selected && <>
            <Select className="laptop:hidden" aria-label={t.pick} value={selected.id} onChange={(event) => choose(event.target.value)}>
              {filtered.map((row) => <option key={row.id} value={row.id}>{row.name} · {row.typeName}{row.published && row.article?.title ? ' · ' + row.article.title : ''}</option>)}
            </Select>
            <nav aria-label={t.pick} className="hidden max-h-below-header min-w-0 flex-col gap-1 overflow-y-auto p-1 laptop:flex">
              {filtered.map((row) => (
                <button key={row.id} type="button" aria-current={selected.id === row.id ? 'true' : undefined}
                  className="group flex w-full cursor-pointer items-center gap-2 rounded-control border border-transparent p-3 text-start text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-current:border-ring aria-current:bg-selected aria-current:text-selected-foreground"
                  onClick={() => choose(row.id)}>
                  {row.published ? <FileText className="size-4 shrink-0" aria-hidden /> : <BookOpen className="size-4 shrink-0" aria-hidden />}
                  <span className="flex min-w-0 flex-1 flex-col gap-1 wrap-anywhere">
                    <strong className="font-semibold"><MatchText query={query} text={row.published && row.article?.title ? row.article.title : row.name} /></strong>
                    <span className="text-caption text-muted-foreground group-aria-current:text-selected-foreground">{row.published ? row.name + ' · ' : ''}{row.typeName}</span>
                  </span>
                  <span className="text-caption tabular-nums"><span className="sr-only">{t.steps} </span>{row.items.length}</span>
                  <ChevronRight className="size-4 shrink-0" aria-hidden />
                </button>
              ))}
            </nav>
          </>}
        </Card>
        {selected ? (
          <article id={selected.id} data-playbook={selected.id.startsWith('playbook-') ? selected.id.slice(9) : undefined}
            data-guide-reader="" ref={reader} tabIndex={-1} aria-labelledby="guide-heading"
            className="flex min-w-0 scroll-mt-20 flex-col gap-4 rounded-card bg-card p-4 shadow-hairline outline-none focus-visible:ring-2 focus-visible:ring-ring tablet:p-5 laptop:col-span-2">
            <div className="flex min-w-0 flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <StatusLabel tone={selected.published ? 'green' : 'blue'}>{source}</StatusLabel>
                <StatusLabel tone="gray">{selected.typeName}</StatusLabel>
                {regulation?.flagged && <StatusLabel tone="orange">{t.review}</StatusLabel>}
              </div>
              <SectionTitle id="guide-heading" className="wrap-anywhere">
                <MatchText query={query} text={selected.published ? regulation?.title || '#' + regulation?.number : selected.name + ' / ' + selected.typeName} />
              </SectionTitle>
              {selected.published && <p className="text-sm text-muted-foreground">{selected.name}</p>}
              {selected.owner && <p className="flex items-center gap-2 text-caption wrap-anywhere text-muted-foreground"><UserRound className="size-4 shrink-0" aria-hidden />{selected.owner}</p>}
            </div>
            {regulation && (
              <div className="flex flex-col gap-2 rounded-control bg-card-soft p-3 text-sm">
                <Link href={`/agent/solutions/${regulation.number}${regulation.locale ? '?locale=' + regulation.locale : ''}`}
                  target="_blank" rel="noopener" className="inline-flex items-center gap-2 self-start rounded-control font-medium wrap-anywhere text-link underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                  <ExternalLink className="size-4 shrink-0" aria-hidden />{t.open} #{regulation.number}
                </Link>
                {!selected.published && <p className="wrap-anywhere">{regulation.title} · {selected.items.length ? t.fallback : t.waiting}</p>}
              </div>
            )}
            {selected.items.length > 0 ? <>
              <Checklist labels={t} query={query} items={selected.items} marked={checks[selected.id] ?? []}
                onChange={(values) => setChecks((current) => ({ ...current, [selected.id]: values }))} />
              <p className="flex items-start gap-2 border-t border-border pt-3 text-caption text-muted-foreground">
                <ListChecks className="size-4 shrink-0" aria-hidden />{t.local}
              </p>
            </> : selected.published && <p className="text-sm text-muted-foreground">{t.noSteps}</p>}
          </article>
        ) : (
          <Card className="flex flex-col items-center gap-3 p-5 text-center laptop:col-span-2">
            <Search aria-hidden className="size-6 text-muted-foreground" />
            <SectionTitle>{t.empty}</SectionTitle>
            <p className="text-sm text-muted-foreground">{t.refine}</p>
            <Button variant="secondary" onClick={reset}>{t.resetFilters}<ArrowRight aria-hidden className="size-4" /></Button>
          </Card>
        )}
      </div>
    </div>
  );
}
