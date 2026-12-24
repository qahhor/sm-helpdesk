import { ChevronDown, ListFilter, RotateCcw, Search } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { ACTIVE_PROBLEM_STATUSES, PROBLEM_KINDS, type ProblemStatus } from '@/modules/hdp/api';
import { formatTicketRef } from '@/lib/ticket-ref';
import { cn } from '@/ui/cn';
import { Card } from '@/ui/components/card';
import { FilterPill, PILL_SELECT } from '@/ui/components/FilterPill';
import { Input } from '@/ui/components/input';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { problemHref, type Queue, tabs, visibility, sorts } from './queue';

export async function ProblemFilters({ queue, modules, counts }: {
  queue: Queue;
  modules: { moduleId: string; name: string }[];
  counts: Partial<Record<ProblemStatus, number>>;
}) {
  const s = await getTranslations('agent.problems');
  const t = await getTranslations('agent.problems.desk');
  const all = Object.values(counts).reduce((sum, count) => sum + count, 0);
  const open = ACTIVE_PROBLEM_STATUSES.reduce((sum, key) => sum + (counts[key] ?? 0), 0);
  const selected = !!(queue.kind || queue.moduleId || queue.visibility);
  const active = selected || !!queue.q || queue.sort !== 'recent' || queue.status !== 'all' || !!queue.after;
  const choice = (name: string, label: string, value: string | undefined, options: readonly (readonly [string, string])[]) => (
    <FilterPill id={`problems-${name}`} label={label} active={name === 'sort' ? value !== 'recent' : !!value} className="min-w-0 max-w-full">
      <Select id={`problems-${name}`} name={name} defaultValue={value ?? ''} className={cn(PILL_SELECT, 'min-w-0 max-w-full')}>
        {name !== 'sort' && <option value="">{label}</option>}
        {options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
      </Select>
    </FilterPill>
  );
  return (
    <Card className="min-w-0 px-3 pt-3 pb-2 tablet:px-4">
      <form method="get" role="search" aria-label={s('filters.label')} key={problemHref(queue)} className="group/problems flex min-w-0 flex-col gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <label htmlFor="problems-q" className="sr-only">{s('filters.q')}</label>
            <Input id="problems-q" name="q" defaultValue={queue.q} autoComplete="off" type="search" maxLength={200} placeholder={t('placeholder', { ref: formatTicketRef(1008) })} className="ps-9" />
          </div>
          <SubmitButton name="status" value={queue.status} className="h-field max-tablet:px-3">
            <Search aria-hidden className="size-4 tablet:hidden" /><span className="max-tablet:sr-only">{s('filters.apply')}</span>
          </SubmitButton>
          {active && <Link href="/agent/problems" aria-label={t('reset')} title={t('reset')} className="inline-flex size-control shrink-0 items-center justify-center rounded-control text-link hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">
            <RotateCcw aria-hidden className="size-4" />
          </Link>}
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2 max-tablet:grid max-tablet:grid-cols-[auto_minmax(0,1fr)]">
          <input type="checkbox" id="problems-toggle" defaultChecked={selected} aria-controls="problems-extra" className="peer sr-only tablet:hidden" />
          <label htmlFor="problems-toggle" className="flex min-h-control cursor-pointer items-center gap-1 rounded-control bg-card-soft px-2 text-sm max-tablet:text-caption font-medium peer-checked:bg-selected peer-checked:text-selected-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring tablet:hidden peer-checked:[&>svg:last-child]:rotate-180">
            <ListFilter aria-hidden className="size-4" />{t('more')}<ChevronDown aria-hidden className="size-4" />
          </label>
          <div id="problems-extra" className="hidden min-w-0 flex-wrap items-center gap-2 max-tablet:order-last max-tablet:col-span-2 peer-checked:flex tablet:flex">
            {choice('module', s('filters.module'), queue.moduleId, modules.map((m) => [m.moduleId, m.name]))}
            {choice('kind', t('kind'), queue.kind, PROBLEM_KINDS.map((v) => [v, t(`kinds.${v}`)]))}
            {choice('visibility', t('visibility'), queue.visibility, visibility.map((v) => [v, t(`view.${v}`)]))}
          </div>
          <div className="ms-auto min-w-0 max-w-full">
            {choice('sort', t('sort'), queue.sort, sorts.map((v) => [v, t(`order.${v}`)]))}
          </div>
        </div>
        <div role="group" aria-label={s('filters.status')} className="flex flex-wrap items-center gap-1 border-t border-border pt-2">
          {tabs.map((status) => (
            <SubmitButton key={status} variant="ghost" size="small" aria-pressed={status === queue.status} name="status" value={status}
              className={cn('gap-1.5 px-2.5 max-tablet:gap-1 max-tablet:px-1.5 max-tablet:text-caption',
                status !== queue.status && status !== 'all' && status !== 'active' && status !== 'draft' && 'max-tablet:hidden max-tablet:group-has-[input:checked]/problems:inline-flex',
                status === queue.status ? 'bg-selected text-selected-foreground hover:bg-selected' : 'text-secondary-foreground')}>
              {status === 'all' ? s('filters.any') : status === 'active' ? s('filters.active') : status === 'draft' ? t('draft') : s(`statuses.${status}`)}
              <span className="rounded-chip bg-card-soft px-1.5 text-xs tabular-nums">{status === 'all' ? all : status === 'active' ? open : counts[status] ?? 0}</span>
            </SubmitButton>
          ))}
        </div>
      </form>
    </Card>
  );
}
