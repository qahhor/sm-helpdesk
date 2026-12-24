import { ChevronDown, ListFilter, RotateCcw, Search } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { formatTicketRef } from '@/lib/ticket-ref';
import { CODE_KINDS, CODE_CHANGE_KINDS } from '@/modules/hda/api/constants';
import { cn } from '@/ui/cn';
import { Card } from '@/ui/components/card';
import { FilterPill, PILL_SELECT } from '@/ui/components/FilterPill';
import { Input } from '@/ui/components/input';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { deskHref, states, type Desk } from './desk';

export async function CodeFilters({ desk, counts, modules, reset }: {
  desk: Desk; counts: Record<Desk['status'], number>; modules: string[]; reset: string;
}) {
  const s = await getTranslations('agent.codeKnowledge');
  const t = await getTranslations('agent.codeKnowledge.desk');
  const choice = (name: 'module' | 'kind' | 'change', options: readonly string[], label: (value: string) => string) => (
    <FilterPill id={`code-${name}`} label={t(name)} active={!!desk[name]} className="min-w-0 max-w-full">
      <Select id={`code-${name}`} name={name} defaultValue={desk[name] ?? ''} className={cn(PILL_SELECT, 'min-w-0 max-w-full')}>
        <option value="">{t(name)}</option>
        {options.map(value => <option key={value} value={value}>{label(value)}</option>)}
      </Select>
    </FilterPill>
  );
  return (
    <Card className="@container min-w-0 px-3 pt-3 pb-2 tablet:px-4">
      <form method="get" role="search" aria-label={s('filters.label')} key={deskHref(desk)} className="group/catalog flex min-w-0 flex-col gap-2">
        {desk.ticket && <input type="hidden" name="ticket" value={formatTicketRef(desk.ticket)} />}
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <label htmlFor="code-q" className="sr-only">{t('placeholder')}</label>
            <Input id="code-q" name="q" defaultValue={desk.q} autoComplete="off" type="search" maxLength={200} placeholder={t('placeholder')} className="ps-9" />
          </div>
          <input type="checkbox" id="code-toggle" defaultChecked={!!(desk.module || desk.kind || desk.change)} aria-controls="code-more" className="peer sr-only @5xl:hidden" />
          <label htmlFor="code-toggle" className="flex min-h-control cursor-pointer items-center gap-1 rounded-control bg-card-soft px-2 text-sm peer-checked:bg-selected peer-checked:text-selected-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring @5xl:hidden peer-checked:[&>svg:last-child]:rotate-180">
            <ListFilter aria-hidden className="size-4" /><span className="max-tablet:sr-only">{t('filters')}</span><ChevronDown aria-hidden className="size-4" />
          </label>
          <div id="code-more" className="hidden min-w-0 flex-wrap items-center gap-2 @max-5xl:order-last @max-5xl:w-full peer-checked:flex @5xl:flex">
            {choice('module', desk.module && !modules.includes(desk.module) ? [desk.module, ...modules] : modules, value => value)}
            {choice('kind', CODE_KINDS, value => s(`kinds.${value}`))}
            {choice('change', CODE_CHANGE_KINDS, value => value === 'same' ? t('same') : s(`changes.${value}`))}
          </div>
          <SubmitButton name="status" value={desk.status} className="h-field max-tablet:px-3">
            <Search aria-hidden className="size-4 tablet:hidden" /><span className="max-tablet:sr-only">{s('filters.apply')}</span>
          </SubmitButton>
          {deskHref(desk) !== reset && <Link href={reset} aria-label={t('reset')} title={t('reset')} className="inline-flex size-control shrink-0 items-center justify-center rounded-control text-link hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">
            <RotateCcw aria-hidden className="size-4" />
          </Link>}
        </div>
        <div role="group" aria-label={s('columns.status')} className="flex flex-wrap items-center gap-1 border-t border-border pt-2">
          {states.map(state => (
            <SubmitButton key={state} variant="ghost" size="small" aria-pressed={state === desk.status} name="status" value={state}
              className={cn('gap-1.5 px-2.5 max-tablet:gap-1 max-tablet:px-1.5 max-tablet:text-caption',
                (state === 'removed' || state === 'rejected') && state !== desk.status && '@max-3xl:hidden @max-3xl:group-has-[input:checked]/catalog:inline-flex',
                state === desk.status ? 'bg-selected text-selected-foreground hover:bg-selected' : 'text-secondary-foreground')}>
              {state === 'all' ? s('filters.all') : s(`statuses.${state}`)}
              <span className="rounded-chip bg-card-soft px-1.5 text-xs tabular-nums">{counts[state]}</span>
            </SubmitButton>
          ))}
        </div>
      </form>
    </Card>
  );
}
