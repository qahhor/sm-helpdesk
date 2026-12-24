import { ListFilter, RotateCcw, Search } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { cn } from '@/ui/cn';
import { Card } from '@/ui/components/card';
import { FilterPill, PILL_SELECT } from '@/ui/components/FilterPill';
import { Input } from '@/ui/components/input';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { categories, orgListHref, orgPath, people, sorts, states, type OrgDesk } from './desk';

type Props = {
  desk: OrgDesk;
  servers: { id: string; name: string }[];
  counts?: Record<OrgDesk['state'], number>;
};

export async function OrgFilters({ desk, servers, counts }: Props) {
  const s = await getTranslations('agent.orgs');
  const t = await getTranslations('agent.orgs.desk');
  const href = orgListHref(desk);
  const serverNames = new Map(servers.map(item => [item.id, item.name]));
  if (desk.server && !serverNames.has(desk.server)) serverNames.set(desk.server, t('missingServer'));
  const picker = <T extends string,>(field: 'category' | 'server' | 'people' | 'sort', label: string, options: readonly T[], display: (value: T) => string) => (
    <FilterPill id={`org-${field}`} label={label} active={field === 'sort' ? desk.sort !== 'name' : !!desk[field]} className="min-w-0 max-w-full">
      <Select id={`org-${field}`} name={field} defaultValue={desk[field] ?? ''}
        title={field === 'server' && desk.server ? serverNames.get(desk.server) : undefined}
        className={cn(PILL_SELECT, 'min-w-0 max-w-full', field === 'server' && 'max-w-48 truncate')}>
        {field !== 'sort' && <option value="">{label}</option>}
        {options.map(value => <option key={value} value={value}>{display(value)}</option>)}
      </Select>
    </FilterPill>
  );

  return (
    <Card className="@container min-w-0 px-3 pt-3 pb-2 tablet:px-4">
      <form key={href} method="get" role="search" className="group flex min-w-0 flex-col gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input id="org-search" name="q" type="search" autoComplete="off" aria-label={s('search')} placeholder={t('placeholder')}
              defaultValue={desk.q} maxLength={100} className="ps-9" />
          </div>
          <input id="org-toggle" type="checkbox" aria-controls="org-more org-order" className="peer sr-only @5xl:hidden"
            defaultChecked={!!(desk.category || desk.server || desk.people || desk.sort !== 'name')} />
          <label htmlFor="org-toggle" className="flex min-h-control cursor-pointer items-center gap-1 rounded-control bg-card-soft px-3 text-sm peer-checked:bg-selected peer-checked:text-selected-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring @5xl:hidden">
            <ListFilter aria-hidden className="size-4" /><span className="sr-only">{t('filters')}</span>
          </label>
          <div id="org-more" className="hidden min-w-0 flex-wrap items-center gap-2 peer-checked:flex @max-5xl:order-last @max-5xl:w-full @5xl:flex">
            {picker('server', t('servers'), Array.from(serverNames.keys()), id => serverNames.get(id)!)}
            {picker('category', t('categories'), categories, value => value === 'none' ? t('none') : t('category', { value }))}
            {picker('people', t('people'), people, key => t(key))}
          </div>
          <SubmitButton name="state" value={desk.state} className="h-field max-tablet:px-3">
            <Search aria-hidden className="size-4 tablet:hidden" /><span className="max-tablet:sr-only">{s('find')}</span>
          </SubmitButton>
          {href !== orgPath && (
            <Link href={orgPath} aria-label={t('reset')} title={t('reset')} className="inline-flex size-control shrink-0 items-center justify-center rounded-control text-link hover:bg-accent">
              <RotateCcw aria-hidden className="size-4" />
            </Link>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
          <div role="group" aria-label={s('state')} className="flex flex-wrap gap-1">
            {states.map(key => (
              <SubmitButton key={key} name="state" value={key} variant="ghost" size="small" aria-pressed={desk.state === key}
                className={cn('gap-1.5 px-2.5 max-tablet:gap-1 max-tablet:px-1 max-tablet:text-xs',
                  desk.state === key ? 'bg-selected text-selected-foreground hover:bg-selected' : 'text-secondary-foreground')}>
                {key === 'all' ? t(key) : <>
                  <span className="@max-md:hidden">{t(key)}</span>
                  <span className="@md:hidden">{t(key === 'active' ? 'activeShort' : 'passiveShort')}</span>
                </>}
                {counts && <span className="rounded-chip bg-card-soft px-1.5 text-xs tabular-nums">{counts[key]}</span>}
              </SubmitButton>
            ))}
          </div>
          <div id="org-order" className="hidden min-w-0 group-has-[input:checked]:flex @5xl:flex">
            {picker('sort', t('sort'), sorts, key => t(key))}
          </div>
        </div>
      </form>
    </Card>
  );
}
