import { ArrowLeft, MessagesSquare, Table2 } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { formatTicketRef } from '@/lib/ticket-ref';
import { listQueue, queueHref, queueTicketHref, type QueueRow, type readQueueLocation } from '@/modules/hdt/api';
import type { StaffContext } from '@/modules/hdu/api';
import { SlaBadge, slaLabelKey } from '@/ui/agent/SlaBadge';
import { cn } from '@/ui/cn';
import { Pagination } from '@/ui/components/Pagination';
import { PriorityBadge } from '@/ui/components/PriorityBadge';
import { TicketStatusLabel } from '@/ui/components/TicketStatusLabel';
import { DialogScroll } from './DialogScroll';

type Location = ReturnType<typeof readQueueLocation>;

export async function QueueViewSwitch({ location }: { location: Location }) {
  const t = await getTranslations('agent.queues.view');
  return (
    <nav aria-label={t('label')} className="inline-flex gap-1 rounded-control border border-border bg-card p-1">
      {(['table', 'dialogs'] as const).map((mode) => {
        const dialogs = mode === 'dialogs';
        const active = Boolean(location.dialogs) === dialogs;
        const Icon = dialogs ? MessagesSquare : Table2;
        return (
          <Link
            key={mode}
            href={queueHref({ ...location, dialogs }, location)}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'inline-flex min-h-control-small items-center gap-2 rounded-control px-3 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring',
              active ? 'bg-selected text-selected-foreground' : 'text-secondary-foreground hover:bg-card-soft',
            )}
          >
            <Icon className="size-4" aria-hidden />
            {t(mode)}
          </Link>
        );
      })}
    </nav>
  );
}

// Одна ссылка на обращение. Передача фокуса стрелками не выполняет переход и не меняет отметку прочтения.
export async function DialogList({ rows, location, current }: { rows: QueueRow[]; location: Location; current?: number }) {
  const t = await getTranslations('agent');
  return (
    <ul data-dialog-list="" aria-label={t(`queues.names.${location.queue}`)} className="divide-y divide-border">
      {rows.map((row) => {
        const sla = slaLabelKey(row.minutesLeft, row.overdue, row.slaClock);
        const active = current === row.number;
        return (
          <li key={row.number}>
            <Link
              data-dialog-number={row.number}
              data-row-link={current === undefined ? '' : undefined}
              href={queueTicketHref(row.number, location, location)}
              prefetch={false}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex min-w-0 flex-col gap-1.5 border-s-4 px-3 py-3 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                active ? 'border-link bg-selected text-selected-foreground' : 'border-transparent hover:bg-card-soft',
              )}
            >
              <span className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-semibold tabular-nums text-link">{formatTicketRef(row.number)}</span>
                <PriorityBadge priority={row.priority} />
                <span className="ms-auto">
                  <SlaBadge
                    phase={row.slaPhase}
                    label={row.status === 'waiting_customer' ? t('queues.sla.paused') : t(`queues.sla.${sla.key}`, { value: sla.value })}
                    wasBreached={row.wasBreached ? t('queues.sla.wasBreached') : undefined}
                  />
                </span>
              </span>
              <span className="line-clamp-2 font-semibold wrap-anywhere" title={row.title}>{row.title}</span>
              <span className="truncate text-xs text-secondary-foreground">
                {[row.orgName, t(`metrics.sources.names.${row.source}`)].filter(Boolean).join(' · ')}
              </span>
              <span className="flex flex-wrap items-center gap-2 text-xs">
                <TicketStatusLabel status={row.status} label={t(`queues.statuses.${row.status}`)} />
                <span className="min-w-0 truncate text-muted-foreground">{row.assigneeName ?? t('queues.unassigned')}</span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

// Подгружается независимо от переписки. Все отборы проходят тот же серверный разбор, что и на странице очередей.
export async function DialogRail({ staff, location, current }: { staff: StaffContext; location: Location; current: number }) {
  const [list, t, c] = await Promise.all([listQueue(staff, location), getTranslations('agent.queues'), getTranslations('common.pagination')]);
  const { page, after } = location;
  return (
    <nav aria-label={t('view.dialogs')} className="sticky top-header hidden max-h-below-header min-w-0 shrink-0 flex-col overflow-hidden rounded-card border border-border bg-card laptop:flex laptop:w-64 wide:w-72">
      <a href="#dialog-thread" className="sr-only focus:not-sr-only focus:px-3 focus:py-2 focus:text-link">{t('view.skip')}</a>
      <Link href={queueHref(location, location)} className="flex items-center gap-2 border-b border-border px-3 py-3 font-semibold text-link hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
        <ArrowLeft className="size-4 shrink-0" aria-hidden />
        {t(`names.${location.queue}`)}
        <span className="ms-auto text-xs font-medium">{t('view.dialogs')}</span>
      </Link>
      {location.q && <p className="truncate border-b border-border bg-card-soft px-3 py-2 text-xs text-secondary-foreground" title={location.q}>{t('search')} · {location.q}</p>}
      <DialogScroll current={current}>
        {!list.items.some((row) => row.number === current) && <p className="border-b border-border p-3 text-sm text-secondary-foreground">{t('view.outside')}</p>}
        <DialogList rows={list.items} location={location} current={current} />
        <Pagination
          label={c('label')}
          labels={{ prev: c('prev'), next: c('next'), first: c('first'), page: c.raw('page') as string }}
          firstHref={after ? queueHref(location, { page: 1 }) : undefined}
          prevHref={!after && page > 1 ? queueHref(location, { page: page - 1 }) : undefined}
          nextHref={list.hasMore ? queueHref(location, list.nextCursor ? { after: list.nextCursor } : { page: page + 1 }) : undefined}
        />
      </DialogScroll>
    </nav>
  );
}
