import { ArrowRight, PhoneIncoming, PhoneMissed, PhoneOutgoing, Timer } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { HISTORY_CALLS, type HistoryCall } from '@/modules/hdh/api/history';
import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { FilterChips } from '@/ui/components/FilterChips';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { TicketRef } from '@/ui/components/TicketRef';
import { SectionTitle } from '@/ui/components/typography';
import { callFilter, callFilters, type MemberNav } from './member-desk';

type Props = { nav: MemberNav; calls: HistoryCall[]; more: boolean; filter?: string; compact?: boolean };
const duration = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

export async function MemberCalls({ nav, calls, more, filter, compact }: Props) {
  const [t, c, d] = await Promise.all([getTranslations('agent'), getTranslations('agent.clientCard'), getDates()]);
  const current = callFilters.find(k => k === filter) ?? 'all';
  const shown = compact ? calls.slice(0, 2) : calls.filter(call => callFilter(call, current));
  const items = callFilters.map(key => ({
    key, href: nav.href('calls', key), count: calls.filter(call => callFilter(call, key)).length,
    label: key === 'all' || key === 'missed' ? t(`calls.filters.${key}`) : c(`desk.${key}`),
  }));
  const uncertain = shown.some(row => !row.confirmed && row.outcome !== 'not_client');
  return (
    <Card className="@container min-w-0" data-testid="person-calls">
      <CardHeader className="gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SectionTitle>{compact ? c('desk.latest') : c('calls.title')}</SectionTitle>
          {compact && calls.length > 0 && (
            <Link className="inline-flex min-h-control-small items-center gap-1 text-sm font-medium text-link hover:underline" href={nav.href('calls')}>
              {c('desk.details')}<ArrowRight aria-hidden className="size-4" />
            </Link>
          )}
        </div>
        {!compact && more && <p className="text-xs text-secondary-foreground">{c('calls.limit', { count: HISTORY_CALLS })}</p>}
        {!compact && calls.length > 0 && <FilterChips label={t('calls.filters.label')} current={current} items={items} />}
        {uncertain && <p className="rounded-control bg-card-soft p-2 text-xs text-secondary-foreground">{c('calls.unconfirmed')}</p>}
      </CardHeader>
      {!shown.length ? (
        <CardContent className="text-sm text-secondary-foreground">{calls.length ? c('desk.noCalls') : c('calls.empty')}</CardContent>
      ) : (
        <ol aria-label={c('calls.caption')} className="divide-y divide-border border-t border-border">
          {shown.map(call => {
            const missed = call.status === 'missed';
            const Icon = missed ? PhoneMissed : call.direction === 'in' ? PhoneIncoming : PhoneOutgoing;
            return (
              <li key={call.callId} data-call-status={call.status} className="grid min-w-0 items-center gap-2 px-4 py-3 text-sm @xl:grid-cols-[1fr_auto]">
                <div className="flex min-w-0 items-start gap-2">
                  <span className={'inline-flex size-control-small shrink-0 items-center justify-center rounded-control ' +
                    (missed ? 'bg-card-soft text-destructive-on-bg' : 'bg-selected text-selected-foreground')}>
                    <Icon aria-hidden className="size-4" />
                  </span>
                  <div className="flex min-w-0 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{t(`calls.direction.${call.direction}`)}</span>
                      <StatusLabel tone={missed ? 'danger' : call.status === 'ended' ? 'gray' : 'green'}>{t(`calls.status.${call.status}`)}</StatusLabel>
                    </div>
                    <span className="tabular-nums">{call.number ?? t('calls.hidden')}</span>
                    {call.outcome === 'not_client' ? <span className="text-xs text-label-orange-fg">{t('calls.notClient')}</span>
                      : call.confirmed ? <span className="text-xs text-label-green-fg">{t('ccCard.confirmed')}</span>
                      : <span className="text-xs text-secondary-foreground">{c('org.callUnconfirmed')}</span>}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 @xl:flex-col @xl:items-end">
                  <time className="text-xs text-secondary-foreground tabular-nums" dateTime={call.startedOn.toISOString()}>{d.dateTime(call.startedOn)}</time>
                  {call.durationS !== null && <span className="inline-flex items-center gap-1 text-xs text-secondary-foreground tabular-nums">
                    <Timer aria-hidden className="size-3.5" /><span className="sr-only">{t('calls.columns.duration')}</span>{duration(call.durationS)}
                  </span>}
                  {call.ticketNumber && <TicketRef number={call.ticketNumber} />}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </Card>
  );
}
