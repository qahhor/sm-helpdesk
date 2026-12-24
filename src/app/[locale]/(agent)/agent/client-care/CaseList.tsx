import { AlarmClock, ArrowRight, CalendarClock, CheckCheck, UserRound } from 'lucide-react';
import { TIME_ZONE } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import type { careBoard } from '@/modules/hdt/api/client-care';
import { cn } from '@/ui/cn';
import { Table, Td, Th, THead, Tr } from '@/ui/components/DataTable';
import { StatusLabel, type StatusTone } from '@/ui/components/StatusLabel';
import { careText } from './view';
import { caseHref, ownerNames, taskKey } from './desk';

type Board = Awaited<ReturnType<typeof careBoard>>;
const cell = 'min-w-0 wrap-anywhere @max-4xl:h-auto @max-4xl:p-0';
export function stageTone(stage: string): StatusTone {
  switch (stage) {
    case 'new': return 'orange';
    case 'contact': return 'blue';
    case 'working': return 'teal';
    case 'review': return 'purple';
    default: return 'gray';
  }
}

export async function CaseList({ rows, staff, list, closed }: Pick<Board, 'rows' | 'staff'> & { list: string; closed: boolean }) {
  const { t, d, signal } = await careText();
  const names = ownerNames(staff);
  return (
    <Table className="border-t border-border @max-4xl:block" data-care-cases="">
      <caption className="sr-only">{t('title')}</caption>
      <THead className="@max-4xl:sr-only">
        <tr>
          {['org', 'signals', 'status', closed ? 'outcome' : 'next', 'owner'].map(k =>
            <Th className="whitespace-normal first:ps-4" key={k}>{t(k)}</Th>)}
        </tr>
      </THead>
      <tbody className="@max-4xl:block">
        {rows.map(row => {
          const owner = row.ownerId ? names.get(row.ownerId) ?? t('former') : t('unassigned');
          const date = row.closedOn ?? row.deadline;
          const Clock = row.overdue ? AlarmClock : row.closedOn ? CheckCheck : CalendarClock;
          const action = row.outcomeCode ?? taskKey(row.status, row.ownerId);
          return (
            <Tr key={row.caseId} data-care-case={row.caseId} className="group relative focus-within:bg-selected @max-4xl:grid @max-4xl:gap-2 @max-4xl:p-4 @lg:@max-4xl:grid-cols-2">
              <th scope="row" className="min-w-0 text-start align-middle font-normal wrap-anywhere @4xl:w-1/5 @4xl:py-4 @4xl:ps-4 @4xl:pe-2">
                <Link href={caseHref(row.caseId, list)} prefetch={false}
                  className="font-semibold text-link after:absolute after:inset-0 group-hover:underline">
                  {row.name}
                </Link>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-secondary-foreground">
                  {row.category && <span>{t('category')} {row.category}</span>}
                  {row.company && <span className="tabular-nums">{row.category && '· '}ID {row.company}</span>}
                </div>
                {!closed && row.high && <StatusLabel className="mt-1.5" tone="orange">{t('high')}</StatusLabel>}
              </th>
              <Td className={cn(cell, '@4xl:w-1/4')}>
                {row.risk && <div className="mb-1 text-sm font-semibold text-label-orange-fg">{t('risk')}</div>}
                <span className="text-xs leading-5 text-secondary-foreground">
                  {row.signals.length ? row.signals.map(signal).join(' · ') : t('noActiveSignals')}
                </span>
              </Td>
              <Td className={cell}>
                <div className="flex flex-wrap gap-1.5">
                  <StatusLabel tone={stageTone(row.status)}>{t(row.status)}</StatusLabel>
                  {row.overdue && <StatusLabel tone="danger">{t('overdue')}</StatusLabel>}
                  {row.contactSoon && <StatusLabel tone="orange">{t('contactSoon')}</StatusLabel>}
                </div>
              </Td>
              <Td className={cn(cell, '@max-lg:row-start-2 @4xl:w-1/5')}>
                <div className="font-medium">{t(action)}</div>
                {date && <time dateTime={date.toISOString()} className={cn('mt-1 flex items-center gap-1.5 text-xs tabular-nums',
                  row.overdue ? 'font-semibold text-destructive-on-bg' : 'text-secondary-foreground')}>
                  <Clock aria-hidden className="size-4 shrink-0" />
                  <span className="sr-only">{t(closed ? 'closed' : 'desk.deadline')}</span>{d.dateTime(date, TIME_ZONE)}
                </time>}
                {row.contactedOn && <div className="mt-1 text-xs text-secondary-foreground">{t('contacted')} · {d.date(row.contactedOn, TIME_ZONE)}</div>}
              </Td>
              <Td className={cn(cell, '@max-4xl:col-span-full @4xl:w-1/6 @4xl:pe-4')}>
                <div className="flex min-w-0 items-center gap-2">
                  <UserRound aria-hidden className="size-4 shrink-0 text-muted-foreground @4xl:hidden" />
                  <span className={cn('min-w-0 text-sm @4xl:text-xs', !row.ownerId && 'font-medium text-label-orange-fg')}>{owner}</span>
                  <ArrowRight aria-hidden className="ms-auto size-4 shrink-0 text-muted-foreground group-hover:text-link" />
                </div>
              </Td>
            </Tr>
          );
        })}
      </tbody>
    </Table>
  );
}
