import { ArrowDownLeft, ArrowUpRight, CalendarDays, CheckCheck, Clock3, Headphones, Inbox, ListFilter, PhoneCall, PhoneMissed, PhoneOutgoing, Search, UserRound, X } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { localizedTitle } from '@/i18n/page-metadata';
import { Link } from '@/i18n/navigation';
import { formatTicketRef, ticketPath } from '@/lib/ticket-ref';
import { CALLS_PAGE_SIZE, listCalls, type CallRowView } from '@/modules/hdh/api/calls';
import { callMediaOf, type CallMediaView, mediaAccess } from '@/modules/hdh/api/recordings';
import { requireStaffActor } from '@/modules/hdu/api';
import { cn } from '@/ui/cn';
import { Alert } from '@/ui/components/alert';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { buttonVariants } from '@/ui/components/button';
import { Table, TableFrame, Td, Th, THead, Tr } from '@/ui/components/DataTable';
import { EmptyState } from '@/ui/components/EmptyState';
import { Input } from '@/ui/components/input';
import { listFooter } from '@/ui/components/list-footer';
import { ListPage } from '@/ui/components/ListPage';
import { Pagination } from '@/ui/components/Pagination';
import { Select } from '@/ui/components/select';
import { TicketRef } from '@/ui/components/TicketRef';
import { listRange } from '@/ui/hotkeys/rows';
import { CallReview } from './CallReview';
import { callDuration, callHref, callLocation, filters, searchPattern, type Params } from './journal';

export const generateMetadata = localizedTitle('agent.calls.title');

const filterIcons = { all: Inbox, missed: PhoneMissed, mine: UserRound, unbound: ListFilter, callback: PhoneOutgoing };
const tones = {
  missed: 'bg-label-orange-bg text-label-orange-fg',
  ringing: 'bg-label-purple-bg text-label-purple-fg',
  answered: 'bg-label-blue-bg text-label-blue-fg',
  ended: 'bg-label-green-bg text-label-green-fg',
};
function directionIcon(row: CallRowView) {
  if (row.status === 'missed') return PhoneMissed;
  if (row.status === 'ringing' || row.status === 'answered') return PhoneCall;
  return row.direction === 'in' ? ArrowDownLeft : ArrowUpRight;
}

export default async function CallsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const staff = await requireStaffActor({ roles: ['agent_l1', 'agent_l2', 'care', 'admin', 'sales'] });
  const params = await searchParams;
  const location = callLocation(params);
  const { filter, page, q, direction, days } = location;
  const [{ rows, counts, hasMore }, access, t, a, c, d] = await Promise.all([
    listCalls(staff, location), mediaAccess(staff), getTranslations('agent.calls'), getTranslations('agent'),
    getTranslations('common'), getDates(),
  ]);
  const withMedia = access.recording || access.transcription;
  const media: Map<string, CallMediaView> = withMedia ? await callMediaOf(staff, rows.map((r) => r.callId)) : new Map();
  const mediaLabel = (m: CallMediaView | undefined) => (m?.transcript ? t(`media.states.${m.transcript}`) : m?.recording ? t('media.hasRecording') : t('media.open'));
  const pageHref = (target: number) => callHref(location, { page: target });
  const filtered = callHref(location) !== '/agent/calls';
  const review = {
    ...t.raw('journal'), handle: t('handle'), link: t('link'), notClient: t('card.notClient'), ticketNumber: t('card.ticketNumber'),
    summary: t('card.summary'), save: t('card.save'), notFound: t('card.errors.not_found'),
  };
  return (
    <ListPage
      title={t('title')}
      breadcrumbs={[{ label: a('nav.groups.work') }, { label: t('title') }]}
      breadcrumbsLabel={a('breadcrumbs')}
      notices={params.done === 'bound' && <Alert tone="success">{t('bound')}</Alert>}
      toolbar={
        <div className="flex min-w-0 flex-col gap-3 rounded-card border border-border bg-card p-3 tablet:p-4">
          <div role="group" aria-label={t('filters.label')} className="grid grid-cols-2 gap-1 rounded-control bg-card-soft p-1 tablet:flex tablet:flex-wrap">
            {filters.map((key) => {
              const Icon = filterIcons[key];
              return (
                <Link key={key} data-filter={key} prefetch={false} href={callHref(location, { filter: key, page: 1 })}
                  aria-current={filter === key ? 'true' : undefined}
                  className={cn('flex min-h-control min-w-0 items-center gap-1.5 rounded-control px-2 py-1 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring tablet:gap-2 tablet:px-3 tablet:text-sm',
                    key === 'callback' && 'col-span-2 tablet:ms-auto',
                    filter === key ? 'bg-selected font-semibold text-selected-foreground' : 'text-secondary-foreground hover:bg-card')}>
                  <Icon className={cn('size-4 shrink-0', key !== 'callback' && 'max-tablet:hidden')} aria-hidden />
                  <span className="min-w-0 wrap-anywhere">{key === 'callback' ? t('journal.callback') : t(`filters.${key}`)}</span>
                  <span className={cn('ms-auto rounded-control px-1.5 py-0.5 text-xs font-semibold tabular-nums',
                    key === 'callback' && counts[key] > 0 ? 'bg-label-orange-bg text-label-orange-fg' : 'bg-card')}>{counts[key]}</span>
                </Link>
              );
            })}
          </div>
          <form key={callHref(location)} method="get" role="search" aria-label={t('journal.search')} className="flex min-w-0 flex-wrap items-center gap-2">
            <input type="hidden" name="filter" value={filter} />
            <div className="relative min-w-0 flex-1 max-tablet:order-1 tablet:min-w-56">
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground max-tablet:hidden" aria-hidden />
              <Input id="calls-q" type="search" name="q" defaultValue={q} pattern={searchPattern} autoComplete="off"
                aria-label={t('journal.search')} title={t('journal.hint')} aria-describedby="call-search-hint"
                placeholder={t('journal.placeholder')} className="tablet:ps-9 tablet:text-sm" />
            </div>
            <div className="flex min-w-0 basis-full gap-2 tablet:basis-auto">
              <Select aria-label={t('journal.direction')} name="direction" defaultValue={direction} className="min-w-0 flex-1 px-2 text-sm tablet:w-auto tablet:flex-none">
                <option value="all">{t('journal.both')}</option>
                <option value="in">{t('journal.inbound')}</option>
                <option value="out">{t('journal.outbound')}</option>
              </Select>
              <div className="relative min-w-0 max-tablet:flex-1">
                <CalendarDays className="pointer-events-none absolute start-3 top-1/2 hidden size-4 -translate-y-1/2 text-muted-foreground tablet:block" aria-hidden />
                <Select aria-label={t('journal.period')} name="days" defaultValue={days} className="px-2 text-sm tablet:ps-9">
                  <option value="1">{t('journal.day')}</option>
                  <option value="7">{t('journal.week')}</option>
                  <option value="30">{t('journal.month')}</option>
                </Select>
              </div>
            </div>
            <SubmitButton className="h-field max-tablet:order-2 max-tablet:w-field max-tablet:px-3">
              <Search className="size-4 tablet:hidden" aria-hidden /><span className="max-tablet:sr-only">{t('journal.find')}</span>
            </SubmitButton>
            {filtered && <Link href="/agent/calls" aria-label={t('journal.reset')} title={t('journal.reset')} className={cn(buttonVariants({ variant: 'secondary', size: 'icon' }), 'max-tablet:order-3')}>
              <X className="size-4" aria-hidden />
            </Link>}
          </form>
          <p id="call-search-hint" className="text-xs text-secondary-foreground">{filter === 'callback' ? t('journal.callbackHint') : t('journal.hint')}</p>
        </div>
      }
      empty={!rows.length && <EmptyState kind={filtered ? 'no-results' : 'empty'} title={filtered ? t('journal.noMatch') : t('empty')}
        text={filtered ? t('journal.emptyFiltered') : t('emptyText')} reset={filtered ? { href: '/agent/calls', label: t('journal.reset') } : undefined} />}
      pagination={<Pagination label={t('pages')} labels={{ prev: c('pagination.prev'), next: c('pagination.next'), first: c('pagination.first'), page: c.raw('pagination.page') as string }}
        firstHref={page > 2 ? pageHref(1) : undefined} prevHref={page > 1 ? pageHref(page - 1) : undefined} nextHref={hasMore ? pageHref(page + 1) : undefined} />}
    >
      <TableFrame label={filter === 'callback' ? t('journal.callbackHint') : t('caption')} footer={await listFooter({ ...listRange(page, CALLS_PAGE_SIZE, rows.length), total: counts[filter] })}>
        <Table data-calls-table="" className="max-laptop:block">
          <caption className="sr-only">{filter === 'callback' ? t('journal.callbackHint') : t('caption')}</caption>
          <THead className="max-laptop:sr-only">
            <tr>
              <Th>{t('columns.number')}</Th>
              <Th>{t('journal.time')}</Th>
              <Th>{t('columns.status')}</Th>
              <Th>{t('columns.ticket')}</Th>
              <Th className="text-end">{t('journal.actions')}</Th>
            </tr>
          </THead>
          <tbody className="max-laptop:block">
            {rows.map((r) => {
              const Icon = directionIcon(r);
              const when = d.dateTime(r.startedOn);
              const number = r.number ?? t('hidden');
              const active = r.status === 'ringing' || r.status === 'answered';
              const unbound = !active && !r.outcome && !r.linked;
              const overdue = r.dueOn && r.dueOn < d.now;
              const status = r.status === 'missed' && r.direction === 'out' ? t('journal.missedOut') : t(`status.${r.status}`);
              const context = [number, t(`direction.${r.direction}`), when].join(' · ');
              return (
                <Tr key={r.callId} data-call-row={r.status} className="max-laptop:flex max-laptop:flex-wrap max-laptop:items-center max-laptop:gap-x-3 max-laptop:gap-y-2 max-laptop:p-3">
                  <Td className="max-laptop:h-auto max-laptop:p-0 laptop:py-3">
                    <div className="flex items-center gap-2.5">
                      <span className={cn('inline-flex size-9 shrink-0 items-center justify-center rounded-chip', r.status === 'missed' ? tones.missed : r.direction === 'in' ? tones.answered : 'bg-label-teal-bg text-label-teal-fg')}>
                        <Icon aria-hidden className="size-4" />
                      </span>
                      <div className="flex flex-col gap-1">
                        <span className="font-semibold whitespace-nowrap tabular-nums">{number}</span>
                        <span className="flex flex-wrap items-center gap-x-1 text-xs text-secondary-foreground">
                          {t(`direction.${r.direction}`)}
                          {r.extension && <span title={t('columns.extension')}> · <span className="sr-only">{t('columns.extension')} </span>{r.extension}</span>}
                          {r.mine && <span title={t('journal.mine')}><UserRound aria-hidden className="size-3.5 text-link" /><span className="sr-only">{t('journal.mine')}</span></span>}
                        </span>
                      </div>
                    </div>
                  </Td>
                  <Td className="whitespace-nowrap tabular-nums max-laptop:ms-auto max-laptop:h-auto max-laptop:p-0 max-laptop:text-end">
                    <time className="flex flex-col gap-1" dateTime={r.startedOn.toISOString()}>
                      <span className="font-semibold">{d.time(r.startedOn)}</span>
                      <span className="text-xs text-secondary-foreground">{d.date(r.startedOn)}</span>
                    </time>
                  </Td>
                  <Td className="max-laptop:h-auto max-laptop:p-0">
                    <span className={cn('inline-flex items-center gap-1.5 rounded-chip px-2 py-1 text-xs font-semibold', tones[r.status])}>
                      <span className="size-1.5 shrink-0 rounded-chip bg-current" />{status}
                    </span>
                    {r.status === 'ended' && r.durationS !== null && <span className="mt-1 flex items-center gap-1 text-xs text-secondary-foreground tabular-nums">
                      <Clock3 className="size-3.5" aria-hidden />{t('journal.talk')} · {callDuration(r.durationS)}
                    </span>}
                  </Td>
                  <Td className="max-laptop:h-auto max-laptop:p-0">
                    <div className="flex flex-col items-start gap-1 text-xs">
                      {r.ticketNumber && <TicketRef number={r.ticketNumber} className="text-sm" />}
                      {r.callback === 'pending' && <span data-callback={overdue ? 'overdue' : 'pending'} className={cn('inline-flex flex-wrap items-center gap-1 font-semibold tabular-nums', overdue ? 'text-destructive-on-bg' : 'text-label-orange-fg')}>
                        <Clock3 className="size-3.5" aria-hidden />
                        {r.dueOn ? <>{overdue ? t('journal.overdue') + ' ·' : t('journal.due')} {d.dateTime(r.dueOn)}</> : t('journal.pending')}
                      </span>}
                      {r.callback === 'responded' && <span className="font-medium text-label-green-fg">{t('journal.responded')}</span>}
                      {r.outcome === 'not_client' && <span className="text-secondary-foreground">{t('card.notClient')}</span>}
                      {r.ticketNumber && r.outcome === 'ticket' && !r.needsSummary && r.status === 'ended' && <span className="inline-flex items-center gap-1 text-secondary-foreground"><CheckCheck className="size-3.5" aria-hidden />{t('journal.summary')}</span>}
                      {unbound && <span className="font-medium text-label-orange-fg">{r.status === 'missed' ? t('journal.noTicket') : t('journal.notLinked')}</span>}
                      {!r.ticketNumber && r.linked && <span>{t('journal.linked')}</span>}
                    </div>
                  </Td>
                  <Td data-call-media-cell={withMedia ? '' : undefined} className="max-laptop:ms-auto max-laptop:h-auto max-laptop:max-w-full max-laptop:p-0">
                    <div className="flex flex-wrap items-center gap-2 laptop:flex-col laptop:items-end">
                      {(unbound || r.needsSummary) && <CallReview key={String(r.ticketNumber)} callId={r.callId} context={context} location={location} linked={r.ticketNumber} labels={review} />}
                      {r.ticketNumber && !r.needsSummary && (
                        <Link href={ticketPath(r.ticketNumber)} className={cn(buttonVariants({ variant: r.callback === 'pending' ? 'secondary' : 'ghost', size: 'small' }), 'min-h-control gap-1.5 px-2 text-link')}>
                          {t('card.open')}<ArrowUpRight aria-hidden className="size-4" /><span className="sr-only"> {t('columns.ticket')} {formatTicketRef(r.ticketNumber)}</span>
                        </Link>
                      )}
                      {withMedia && (media.has(r.callId) || r.status === 'ended') &&
                        <Link href={`/agent/calls/${r.callId}`} className="inline-flex min-h-control-small items-center gap-1 text-xs font-semibold text-link hover:underline">
                          <Headphones aria-hidden className="size-4 shrink-0" />{mediaLabel(media.get(r.callId))}
                          <span className="sr-only">{t('media.rowContext', { time: when })}</span>
                        </Link>}
                    </div>
                  </Td>
                </Tr>
              );
            })}
          </tbody>
        </Table>
      </TableFrame>
    </ListPage>
  );
}
