import { ChevronDown, ListFilter, RotateCcw, Search } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { DEV_TASK_QUERY_MAX, DEV_TASK_SCOPES, DEV_TASK_STATES, DEV_TRACKERS, type DevTaskStatus } from '@/modules/hdw/api/dev-tasks';
import { cn } from '@/ui/cn';
import { Card } from '@/ui/components/card';
import { FilterPill, PILL_SELECT } from '@/ui/components/FilterPill';
import { Input } from '@/ui/components/input';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { deskHref, deskPath, type Desk } from './desk';

export async function TaskFilters({ desk, counts }: { desk: Desk; counts: Record<DevTaskStatus, number> }) {
  const s = await getTranslations('agent.devTasks');
  const t = await getTranslations('agent.devTasks.desk');
  const states = await getTranslations('agent.ticket.devTask.statuses');
  const open = counts.todo + counts.in_progress;
  const closed = counts.done + counts.cancelled;
  const totals = { ...counts, all: open + closed, open, closed };
  const active = deskHref(desk) !== deskPath;
  const choice = (name: 'scope' | 'tracker', options: typeof DEV_TASK_SCOPES | typeof DEV_TRACKERS) => (
    <FilterPill id={`dev-tasks-${name}`} label={t(name)} active={!!desk[name]} className="min-w-0 max-w-full">
      <Select id={`dev-tasks-${name}`} name={name} defaultValue={desk[name] ?? ''} className={cn(PILL_SELECT, 'min-w-0 max-w-full')}>
        <option value="">{t(name)}</option>
        {options.map((value) => <option key={value} value={value}>{t(`options.${value}`)}</option>)}
      </Select>
    </FilterPill>
  );
  return (
    <Card className="@container min-w-0 px-3 pt-3 pb-2 tablet:px-4">
      <form method="get" role="search" aria-label={s('filters.label')} key={deskHref(desk)} className="group/tasks flex min-w-0 flex-col gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <label htmlFor="dev-tasks-q" className="sr-only">{s('filters.query')}</label>
            <Input id="dev-tasks-q" name="q" defaultValue={desk.q} autoComplete="off" type="search" maxLength={DEV_TASK_QUERY_MAX} placeholder={t('placeholder')} aria-describedby="dev-query-hint" className="peer ps-9 @4xl:placeholder:text-transparent" />
            <span id="dev-query-hint" className="pointer-events-none absolute inset-y-0 start-9 end-2 hidden items-center truncate text-sm text-muted-foreground @4xl:peer-placeholder-shown:flex">{t('searchHint')}</span>
          </div>
          <input type="checkbox" id="dev-toggle" defaultChecked={!!(desk.scope || desk.tracker)} aria-controls="dev-more" className="peer sr-only @3xl:hidden" />
          <label htmlFor="dev-toggle" className="flex min-h-control cursor-pointer items-center gap-1 rounded-control bg-card-soft px-2 text-sm peer-checked:bg-selected peer-checked:text-selected-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring @3xl:hidden peer-checked:[&>svg:last-child]:rotate-180">
            <ListFilter aria-hidden className="size-4" /><span className="max-tablet:sr-only">{t('filters')}</span><ChevronDown aria-hidden className="size-4" />
          </label>
          <div id="dev-more" className="hidden min-w-0 flex-wrap items-center gap-2 @max-3xl:order-last @max-3xl:w-full peer-checked:flex @3xl:flex">
            <p className="w-full text-caption text-secondary-foreground @3xl:hidden">{t('searchHint')}</p>
            {choice('scope', DEV_TASK_SCOPES)}
            {choice('tracker', DEV_TRACKERS)}
          </div>
          <SubmitButton name="state" value={desk.state} className="h-field max-tablet:px-3">
            <Search aria-hidden className="size-4 tablet:hidden" /><span className="max-tablet:sr-only">{s('filters.apply')}</span>
          </SubmitButton>
          {active && <Link href={deskPath} aria-label={t('reset')} title={t('reset')} className="inline-flex size-control shrink-0 items-center justify-center rounded-control text-link hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">
            <RotateCcw aria-hidden className="size-4" />
          </Link>}
        </div>
        <div role="group" aria-label={s('columns.status')} className="flex flex-wrap items-center gap-1 border-t border-border pt-2">
          {DEV_TASK_STATES.map((state) => {
            const group = state === 'all' || state === 'open' || state === 'closed';
            return (
              <SubmitButton key={state} variant="ghost" size="small" aria-pressed={state === desk.state} name="state" value={state}
                className={cn('gap-1.5 px-2.5 max-tablet:gap-1 max-tablet:px-1.5 max-tablet:text-caption',
                  !group && state !== desk.state && '@max-3xl:hidden @max-3xl:group-has-[input:checked]/tasks:inline-flex',
                  state === desk.state ? 'bg-selected text-selected-foreground hover:bg-selected' : 'text-secondary-foreground')}>
                {group ? s(`filters.${state}`) : states(state)}
                <span className="rounded-chip bg-card-soft px-1.5 text-xs tabular-nums">{totals[state]}</span>
              </SubmitButton>
            );
          })}
        </div>
      </form>
    </Card>
  );
}
