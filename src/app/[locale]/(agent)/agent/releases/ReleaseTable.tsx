import { ChevronRight, Globe, ListFilter, LockKeyhole, MessagesSquare, RotateCcw, Search, SquareCode, Users } from 'lucide-react';
import { getDates } from '@/i18n/dates';
import { getTranslations } from 'next-intl/server';
import type { Locale } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import { KB_AUDIENCES } from '@/modules/hdk/api/constants';
import type { listEditorReleases } from '@/modules/hdk/api/release-list';
import type { ModuleOption } from '@/modules/hdr/api';
import { cn } from '@/ui/cn';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { FilterPill, PILL_SELECT } from '@/ui/components/FilterPill';
import { Input } from '@/ui/components/input';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Table, TableFrame, THead, Th, Tr, Td } from '@/ui/components/DataTable';
import { Pagination } from '@/ui/components/Pagination';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { deskPath, kinds, releaseHref, states, type Desk } from './desk';

type Result = Awaited<ReturnType<typeof listEditorReleases>>;
const audienceIcon = { clients: Users, public: Globe, internal: LockKeyhole };
const cell = '@max-4xl:h-auto @max-4xl:p-0';

export async function ReleaseTable({ desk, list, modules, locale }: { desk: Desk; list: Result; modules: ModuleOption[]; locale: Locale }) {
  const [s,t,c,d] = await Promise.all([getTranslations('ReleaseEditor'),getTranslations('ReleaseEditor.desk'),getTranslations('common'),getDates()]);
  const active = releaseHref(desk) !== deskPath;
  const names = new Map(modules.map(m => [m.moduleId,m.name]));
  const choice = (field: 'audience' | 'moduleId' | 'kind', label: string, options: readonly string[], name: (key: string) => string) => (
    <FilterPill id={`release-${field}`} label={label} active={!!desk[field]} className="min-w-0 max-w-full">
      <Select id={`release-${field}`} name={field} defaultValue={desk[field] ?? ''} className={cn(PILL_SELECT,'min-w-0 max-w-full')}>
        <option value="">{label}</option>
        {options.map(value => <option key={value} value={value}>{name(value)}</option>)}
      </Select>
    </FilterPill>
  );
  const other = list.counts.all > 0 && !list.counts[desk.state];
  const page = (n: number) => releaseHref({ ...desk, page: n });
  return <>
    <Card className="@container min-w-0 px-3 pt-3 pb-2 tablet:px-4">
      <form method="get" role="search" aria-label={t('search')} key={releaseHref(desk)} className="flex min-w-0 flex-col gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input id="release-q" name="q" aria-label={t('search')} defaultValue={desk.q} autoComplete="off" type="search" maxLength={200} placeholder={t('placeholder')} className="ps-9" />
          </div>
          <input type="checkbox" id="release-toggle" defaultChecked={!!(desk.audience || desk.moduleId || desk.kind)} aria-controls="release-more" className="peer sr-only @5xl:hidden" />
          <label htmlFor="release-toggle" className="flex min-h-control cursor-pointer items-center gap-1 rounded-control bg-card-soft px-3 text-sm peer-checked:bg-selected peer-checked:text-selected-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring @5xl:hidden">
            <ListFilter aria-hidden className="size-4" /><span className="max-tablet:sr-only">{t('filters')}</span>
          </label>
          <div id="release-more" className="hidden min-w-0 flex-wrap items-center gap-2 @max-5xl:order-last @max-5xl:w-full peer-checked:flex @5xl:flex">
            {choice('audience',t('audiences'),KB_AUDIENCES,key => s(`audiences.${key}`))}
            {choice('moduleId',t('modules'),Array.from(names.keys()),key => names.get(key) ?? '')}
            {choice('kind',t('kinds'),kinds,key => s(`kinds.${key}`))}
          </div>
          <SubmitButton name="state" value={desk.state} className="h-field max-tablet:px-3">
            <Search aria-hidden className="size-4 tablet:hidden" /><span className="max-tablet:sr-only">{t('apply')}</span>
          </SubmitButton>
          {active && <Link href={deskPath} aria-label={t('reset')} title={t('reset')} className="inline-flex size-control shrink-0 items-center justify-center rounded-control text-link hover:bg-accent">
            <RotateCcw aria-hidden className="size-4" />
          </Link>}
        </div>
        <div role="group" aria-label={t('status')} className="flex flex-wrap gap-1 border-t border-border pt-2">
          {states.map(key => (
            <SubmitButton key={key} name="state" value={key} aria-pressed={key === desk.state} variant="ghost" size="small"
              className={cn('gap-1.5 px-2.5 max-tablet:gap-1 max-tablet:px-1.5 max-tablet:text-caption',key === desk.state ? 'bg-selected text-selected-foreground hover:bg-selected' : 'text-secondary-foreground')}>
              {key === 'all' ? t('all') : t(key)}
              <span className="rounded-chip bg-card-soft px-1.5 text-xs tabular-nums">{list.counts[key]}</span>
            </SubmitButton>
          ))}
        </div>
      </form>
    </Card>
    {!list.items.length ? <Card>{active ? <EmptyState kind="no-results" title={t('noResults')} text={other ? t('other') : t('hint')}
      reset={other ? {href:releaseHref({...desk,state:'all',page:0}),label:t('showAll')} : {href:deskPath,label:t('reset')}} />
      : <EmptyState title={s('empty')} text={t('start')} />}</Card> :
      <TableFrame label={s('heading')} className="@container">
        <Table aria-label={s('heading')} data-testid="release-list" className="@max-4xl:block">
          <THead className="@max-4xl:sr-only"><tr>
            <Th>{t('release')}</Th><Th>{s('date')}</Th><Th>{s('audience')}</Th><Th>{t('links')}</Th><Th>{t('status')}</Th>
          </tr></THead>
          <tbody className="@max-4xl:block">
            {list.items.map(row => {
              const title = row.titles[locale] || row.titles.ru || Object.values(row.titles)[0];
              const Icon = audienceIcon[row.audience];
              const tags = row.moduleIds.map(id => names.get(id) ?? t('inactive'));
              return <Tr key={row.releaseId} data-release-version={row.version} className="group relative focus-within:bg-accent @max-4xl:flex @max-4xl:flex-wrap @max-4xl:items-center @max-4xl:gap-x-4 @max-4xl:gap-y-2 @max-4xl:p-3">
                <Td className={cn(cell,'min-w-0 @4xl:w-2/5 @max-4xl:w-full')}>
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <Link href={releaseHref(desk,{edit:row.releaseId})} prefetch={false} className="font-semibold tabular-nums text-link after:absolute after:inset-0 group-hover:underline">{row.version}</Link>
                    <span className="min-w-0 font-semibold wrap-anywhere">{title ?? t('untitled')}</span>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-secondary-foreground">
                    <span>{t('items')} {row.total}</span>
                    {tags.length>0 && <span className="wrap-anywhere">{tags.slice(0,2).join(', ')}{tags.length > 2 && ` +${tags.length-2}`}</span>}
                  </div>
                </Td>
                <Td className={cell}><time dateTime={row.releasedAt} className="whitespace-nowrap tabular-nums">{d.date(row.releasedAt)}</time></Td>
                <Td className={cell}><span className="inline-flex items-center gap-1.5"><Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />{s(`audiences.${row.audience}`)}</span></Td>
                <Td className={cell}><span className="inline-flex items-center gap-3 text-secondary-foreground">
                  <span title={t('tasks')} className="inline-flex items-center gap-1"><SquareCode className="size-4" aria-hidden /><span className="sr-only">{t('tasks')} </span>{row.tasks}</span>
                  <span title={t('tickets')} className="inline-flex items-center gap-1"><MessagesSquare className="size-4" aria-hidden /><span className="sr-only">{t('tickets')} </span>{row.tickets}</span>
                </span></Td>
                <Td className={cell}><span className="flex items-center justify-between gap-2"><StatusLabel tone={row.status === 'published' ? 'green' : 'orange'}>{s(`states.${row.status}`)}</StatusLabel><ChevronRight className="size-4 text-muted-foreground group-hover:text-link @max-4xl:hidden" aria-hidden /></span></Td>
              </Tr>;
            })}
          </tbody>
        </Table>
      </TableFrame>}
    <Pagination label={s('heading')} labels={{ prev:c('pagination.prev'),next:c('pagination.next'),first:c('pagination.first'),page:c.raw('pagination.page') as string }}
      {...(desk.page > 1 ? {firstHref:page(0)} : {})} {...(desk.page ? {prevHref:page(desk.page-1)} : {})} {...(list.hasMore && desk.page < 10000 ? {nextHref:page(desk.page+1)} : {})}/>
  </>;
}
