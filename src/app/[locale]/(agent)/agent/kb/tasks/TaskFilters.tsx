import { ChevronDown, ListFilter, RotateCcw, Search } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { LOCALES } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import { KB_LIST_QUERY_MAX } from '@/modules/hdk/api/constants';
import { cn } from '@/ui/cn';
import { FilterPill, PILL_SELECT } from '@/ui/components/FilterPill';
import { Checkbox } from '@/ui/components/checkbox';
import { Input } from '@/ui/components/input';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { deadlines, type Filters, groups, priorities, sorts, states, taskHref } from './inbox';

export async function TaskFilters({ filters, counts }: {
  filters: Filters;
  counts: Record<Filters['due'], number>;
}) {
  const k = await getTranslations('agent.kb.tasks');
  const t = await getTranslations('agent.kb.tasks.desk');
  const f = await getTranslations('agent.kb.flow');
  const tr = await getTranslations('agent.kb.translations');
  const path = '/agent/kb/tasks';
  const active = taskHref(filters) !== path;
  const choice = <T extends string,>(name: 'group' | 'priority' | 'state' | 'lang' | 'sort', options: readonly T[], label: (v: T) => string) => (
    <FilterPill id={`task-${name}`} label={t(name)} active={name === 'sort' ? filters.sort !== 'priority' : !!filters[name]} className="min-w-0 max-w-full">
      <Select id={`task-${name}`} name={name} defaultValue={filters[name] ?? ''} className={cn(PILL_SELECT, 'min-w-0 max-w-full')}>
        {name !== 'sort' && <option value="">{t(name)}</option>}
        {options.map((v) => <option key={v} value={v}>{label(v)}</option>)}
      </Select>
    </FilterPill>
  );
  return (
    <form method="get" role="search" aria-label={t('search')} key={taskHref(filters)} className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <label htmlFor="task-q" className="sr-only">{t('search')}</label>
          <Input id="task-q" name="q" type="search" autoComplete="off" defaultValue={filters.q} placeholder={t('placeholder')} maxLength={KB_LIST_QUERY_MAX} className="ps-9" />
        </div>
        <SubmitButton name="due" value={filters.due} className="h-field max-tablet:px-3">{t('apply')}</SubmitButton>
        {active && (
          <Link href={path} aria-label={t('reset')} title={t('reset')} className="inline-flex size-control shrink-0 items-center justify-center rounded-control text-link hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">
            <RotateCcw aria-hidden className="size-4" />
          </Link>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Checkbox id="task-filter-toggle" aria-controls="task-extra" defaultChecked={!!(filters.group || filters.lang || filters.priority || filters.state)} className="peer sr-only tablet:hidden" />
        <label htmlFor="task-filter-toggle" className="flex min-h-control cursor-pointer items-center gap-2 rounded-control bg-card-soft px-3 text-sm font-medium peer-checked:bg-selected peer-checked:text-selected-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring tablet:hidden peer-checked:[&>svg:last-child]:rotate-180">
          <ListFilter aria-hidden className="size-4" />{t('more')}<ChevronDown aria-hidden className="size-4" />
        </label>
        <div id="task-extra" className="hidden min-w-0 flex-wrap items-center gap-2 max-tablet:order-last max-tablet:basis-full peer-checked:flex tablet:flex">
          {choice('group', groups, (value) => t(`kind.${value}`))}
          {choice('priority', priorities, (value) => t(`rank.${value}`))}
          {choice('state', states, (value) => value === 'missing' || value === 'outdated' || value === 'machine' ? tr(`kinds.${value}`) : f(`states.${value}`))}
          {choice('lang', LOCALES, (value) => k(`locales.${value}`))}
        </div>
        <div className="ms-auto min-w-0 max-w-full">
          {choice('sort', sorts, (value) => t(`order.${value}`))}
        </div>
      </div>
      <div role="group" aria-label={t('deadline')} className="flex flex-wrap items-center gap-1 border-t border-border pt-2">
        {deadlines.map((due) => (
          <SubmitButton key={due} name="due" value={due} aria-pressed={filters.due === due} variant="ghost" size="small"
            className={cn('gap-1.5 px-2.5 max-tablet:gap-1 max-tablet:px-1.5 max-tablet:text-caption', filters.due === due ? 'bg-selected text-selected-foreground hover:bg-selected' : 'text-secondary-foreground')}>
            {t(`due.${due}`)}
            <span className={cn('rounded-chip bg-card-soft px-1.5 text-xs tabular-nums', due === 'overdue' && counts[due] > 0 && 'bg-destructive-bg text-destructive-on-bg')}>{counts[due]}</span>
          </SubmitButton>
        ))}
      </div>
    </form>
  );
}
