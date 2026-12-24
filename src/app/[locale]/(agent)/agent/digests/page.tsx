import {AlarmClock, ArrowDownWideNarrow, BookOpen, ChevronRight, CodeXml, Lightbulb, RotateCcw, Search, Sunrise, Ticket} from 'lucide-react';
import {getFormatter, getTranslations} from 'next-intl/server';
import {getDates} from '@/i18n/dates';
import {Link} from '@/i18n/navigation';
import {localizedTitle} from '@/i18n/page-metadata';
import {REPORT_KINDS} from '@/modules/hda/api/constants';
import {listDigests} from '@/modules/hda/api/digests';
import {requireStaffActor} from '@/modules/hdu/api';
import {cn} from '@/ui/cn';
import {AgentMark} from '@/ui/components/AgentMark';
import {Table, THead, Th, Tr, Td} from '@/ui/components/DataTable';
import {EmptyState} from '@/ui/components/EmptyState';
import {Input} from '@/ui/components/input';
import {Label} from '@/ui/components/label';
import {PageHeader} from '@/ui/components/PageHeader';
import {Pagination} from '@/ui/components/Pagination';
import {Select} from '@/ui/components/select';
import {StatusLabel} from '@/ui/components/StatusLabel';
import {SubmitButton} from '@/ui/components/SubmitButton';
import {digestFilters, digestHref, type DigestSearch, windows} from './filters';
import {ReviewSummary} from './ReviewSummary';

export const generateMetadata = localizedTitle('agent.digests.title');

const kinds = {
  morning: {icon: Sunrise, tone:'text-label-orange-fg'},
  kb_hygiene: {icon: BookOpen, tone:'text-label-teal-fg'},
  ideas: {icon: Lightbulb, tone:'text-label-purple-fg'},
  code_scan: {icon: CodeXml, tone:'text-label-blue-fg'},
};

export default async function DigestsPage({searchParams}: {searchParams: Promise<DigestSearch>}) {
  const staff = await requireStaffActor();
  const filters = digestFilters(await searchParams);
  const {find, kind, days, status, after} = filters;
  const [t,s,c,d,format,{items,totals,nextCursor}] = await Promise.all([
    getTranslations('agent'), getTranslations('agent.digests'), getTranslations('common'), getDates(), getFormatter(),
    listDigests(staff, {q:find, kind, status, days:days ? Number(days) : undefined, cursor:after}),
  ]);
  const filtered = Boolean(find || kind || days || status || after);
  const count = status ? totals[status] : totals.reviewed + totals.unverified;
  const reset = {href:'/agent/digests', label:s('desk.reset')};
  const pageHref = (cursor?: string) => digestHref({...filters, after:cursor});
  return (
    <>
      <PageHeader title={s('title')} breadcrumbs={[{label:t('nav.groups.analytics')}, {label:s('title')}]}
        breadcrumbsLabel={t('breadcrumbs')} action={filtered &&
          <Link href={reset.href} prefetch={false} className="inline-flex min-h-control items-center gap-1.5 text-sm text-link hover:underline">
            <RotateCcw aria-hidden className="size-4"/>{reset.label}
          </Link>}/>
      <div className="@container grid min-w-0 gap-4">
        <form key={pageHref()} method="get" role="search" aria-label={s('filters.label')}
          className="flex min-w-0 flex-col gap-3 rounded-card border border-border bg-card p-3 @sm:grid @sm:grid-cols-2 @4xl:flex @4xl:flex-row @4xl:items-end @4xl:p-4">
          {status && <input type="hidden" name="status" value={status}/>}
          <div className="col-span-full flex min-w-0 flex-1 flex-col gap-1">
            <Label htmlFor="digests-find">{s('desk.search')}</Label>
            <div className="relative">
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden/>
              <Input type="search" name="find" id="digests-find" placeholder={s('desk.find')} defaultValue={find}
                className="w-full ps-9" autoComplete="off" maxLength={100} data-live-search=""/>
            </div>
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor="digests-kind">{s('filters.kind')}</Label>
            <Select id="digests-kind" name="kind" defaultValue={kind ?? ''}>
              <option value="">{s('filters.any')}</option>
              {REPORT_KINDS.map(value => <option key={value} value={value}>{s(`kinds.${value}`)}</option>)}
            </Select>
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor="digests-days">{s('desk.age')}</Label>
            <Select id="digests-days" name="days" defaultValue={days ?? ''}>
              <option value="">{s('desk.allTime')}</option>
              {windows.map(value => <option key={value} value={value}>{s(`desk.windows.${value}`)}</option>)}
            </Select>
          </div>
          <SubmitButton className="col-span-full h-field">{s('filters.apply')}</SubmitButton>
        </form>
        <div className="grid min-w-0 gap-2">
          <ReviewSummary filters={filters} totals={totals}/>
          <p className="text-xs text-muted-foreground">{s('desk.rateHint')}</p>
        </div>
        <div className="min-w-0 rounded-card border border-border bg-card">
          {!items.length ? (
            <div data-digest-empty>
              {filtered ? <EmptyState kind="no-results" title={s('desk.empty')} text={s('desk.tryAgain')} reset={reset}/>
                : <EmptyState title={s('empty')} text={s('emptyText')}/>}
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3 text-sm">
                <h2 className="font-semibold">{s('desk.count')} · {format.number(count)}</h2>
                <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                  <ArrowDownWideNarrow aria-hidden className="size-4"/>{s('desk.newFirst')} · {d.timeZone}
                </span>
              </div>
              <Table aria-label={s('title')} data-testid="agent-digests" className="block @4xl:table">
                <THead className="hidden @4xl:table-header-group">
                  <Tr>{(['title','kind','date','mark'] as const).map(column => <Th key={column}>{s(`columns.${column}`)}</Th>)}</Tr>
                </THead>
                <tbody className="block @4xl:table-row-group">
                  {items.map(row => {
                    const {icon:Icon,tone} = kinds[row.kind];
                    return (
                      <Tr key={row.id} data-digest-row={row.id}
                        className="relative flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-4 @4xl:table-row">
                        <Td className="@max-4xl:h-auto w-full p-0 @4xl:w-auto @4xl:px-3 @4xl:py-3">
                          <Link prefetch={false} href={digestHref(filters,row.id)}
                            className="font-semibold text-link wrap-anywhere after:absolute after:inset-0 hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                            {row.title}
                          </Link>
                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                            {row.periodFrom && row.periodTo && <span>{d.range(row.periodFrom,row.periodTo)}</span>}
                            {row.tickets > 0 && <span className="inline-flex items-center gap-1">
                              <Ticket className="size-3.5" aria-hidden/>{s('tickets')} · {format.number(row.tickets)}
                            </span>}
                            {row.risk !== null && <span className={cn('inline-flex items-center gap-1',row.risk > 0 && 'font-medium text-label-orange-fg')}>
                              <AlarmClock aria-hidden className="size-3.5"/>{s('desk.labels.sla_risk')} · {format.number(row.risk)}
                            </span>}
                          </div>
                        </Td>
                        <Td className="@max-4xl:h-auto p-0 @4xl:px-3 @4xl:py-3">
                          <span className="flex items-center gap-2 text-xs @4xl:text-sm">
                            <Icon aria-hidden className={cn('size-4 shrink-0',tone)}/>{s(`kinds.${row.kind}`)}
                          </span>
                        </Td>
                        <Td className="@max-4xl:h-auto p-0 text-xs text-secondary-foreground tabular-nums @4xl:px-3 @4xl:py-3 @4xl:text-sm">
                          <time dateTime={row.createdOn.toISOString()}>{d.date(row.createdOn)}{' '}
                            <span className="text-xs text-muted-foreground @4xl:block">{d.time(row.createdOn)}</span>
                          </time>
                        </Td>
                        <Td className="@max-4xl:h-auto w-full p-0 @4xl:w-auto @4xl:px-3 @4xl:py-3">
                          <div className="flex items-center justify-between gap-2">
                            {row.status === 'reviewed' ? <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <StatusLabel tone="green">{s('statuses.reviewed')}</StatusLabel>
                              <span className="text-xs text-muted-foreground">{s('author')}</span>
                            </div> : <AgentMark label={t('aiStaff.mark')} className="whitespace-normal"/>}
                            <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground"/>
                          </div>
                        </Td>
                      </Tr>
                    );
                  })}
                </tbody>
              </Table>
            </>
          )}
        </div>
        <Pagination label={s('pages')}
          labels={{prev:c('pagination.prev'),next:c('pagination.next'),first:c('pagination.first'),page:c.raw('pagination.page') as string}}
          {...(after ? {firstHref:pageHref()} : {})}
          {...(nextCursor ? {nextHref:pageHref(nextCursor)} : {})}/>
      </div>
    </>
  );
}
