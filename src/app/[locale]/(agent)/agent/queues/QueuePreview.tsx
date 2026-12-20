import { ArrowUpRight, LockKeyhole, X } from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { getAgentTicket, isHdtError, queueHref, queueTicketHref, type QueueLocation, type QueueTarget } from '@/modules/hdt/api';
import type { StaffContext } from '@/modules/hdu/api';
import { buttonVariants } from '@/ui/components/button';
import { cn } from '@/ui/cn';
import { Card, CardContent } from '@/ui/components/card';
import { Markdown } from '@/ui/components/markdown';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { formatTicketRef } from '@/lib/ticket-ref';
import { PriorityBadge } from '@/ui/components/PriorityBadge';
import { TicketStatusLabel } from '@/ui/components/TicketStatusLabel';
import { SlaBadge, slaLabelKey } from '@/ui/agent/SlaBadge';
import { PeekDialog } from './PeekDialog';
import { previewMessages } from './preview-messages';

// Обращение рядом со списком (UX-A-01): только на широком экране и только когда строка выбрана (стрелки или нажатие
// на строку); пустой колонки "выберите обращение" больше нет (план U1, решение 6; решение 0303). Полная страница по
// кнопке, "Закрыть" убирает панель. Просмотр рядом не отмечает визит: отметку ставит полная страница.

export async function QueuePreview({ number, location, staff, modal }: { modal?: boolean; number: number; location: QueueLocation & Pick<QueueTarget, 'page' | 'after'>; staff: StaffContext }) {
  const t = await getTranslations('agent');
  const d = await getDates();
  const ticket = await getAgentTicket(staff, number).catch((error: unknown) => {
    // Номер из адреса, которого нет или который недоступен: панель говорит об этом, а не роняет страницу очереди.
    if (isHdtError(error)) return null;
    throw error;
  });
  const close = queueHref(location, location.after ? { after: location.after } : { page: location.page });
  const running = ticket && ticket.status !== 'resolved' && ticket.status !== 'closed' && !ticket.sla.pausedSince;
  const left = running && slaLabelKey(ticket.sla.minutesLeft, ticket.sla.overdue, ticket.sla.clock);
  // У длинного обращения действия должны оставаться в одной строке, в том числе при длинных переводах.
  const action = (variant: 'primary' | 'secondary') => cn(
    buttonVariants({ variant, size: 'small' }),
    'h-auto min-h-11 min-w-0 flex-auto shrink gap-1 px-2 py-1 text-center whitespace-normal wrap-anywhere',
  );
  const content = (
      <Card className={modal ? 'flex min-h-0 flex-col overflow-hidden rounded-none border-0 shadow-none' : 'flex max-h-sheet flex-col overflow-hidden'}>
        <div className="flex shrink-0 items-stretch gap-2 border-b border-border p-3">
          {ticket && (
            <>
              <Link href={queueTicketHref(ticket.number, { ...location, dialogs: true }, location)} prefetch={false} className={action('primary')}>
                {t('queues.view.open')}
              </Link>
              <Link href={queueTicketHref(ticket.number, location, location)} prefetch={false} className={action('secondary')}>
                {t('queues.preview.open')}
                <ArrowUpRight aria-hidden className="size-4 shrink-0" />
              </Link>
            </>
          )}
          {!modal && <Link href={close} className={cn(buttonVariants({ variant: 'ghost', size: 'icon' }), 'ms-auto size-11 self-center')}
            aria-label={t('queues.preview.close')} title={t('queues.preview.close')} data-preview-close="">
            <X aria-hidden className="size-5" />
          </Link>}
        </div>
        <CardContent className="flex min-h-0 flex-col gap-4 overflow-y-auto pt-4 text-sm wrap-anywhere">
          {!ticket ? (
            <p className="text-muted-foreground">{t('queues.preview.missing')}</p>
          ) : (
            <>
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold tabular-nums text-muted-foreground">{formatTicketRef(ticket.number)}</span>
                  <PriorityBadge priority={ticket.priority} />
                  <TicketStatusLabel status={ticket.status} label={t(`queues.statuses.${ticket.status}`)} />
                  {left && <SlaBadge phase={ticket.sla.phase} label={t(`queues.sla.${left.key}`, { value: left.value })} wasBreached={ticket.sla.wasBreached ? t('queues.sla.wasBreached') : undefined} />}
                </div>
                <h2 className="text-base font-semibold">{ticket.title}</h2>
                <div className="flex flex-col gap-1 text-secondary-foreground">
                  <p className="flex flex-wrap gap-x-3">
                    {ticket.org && <span className="font-medium">{ticket.org.name}</span>}
                    <span data-source={ticket.source}>{t(`metrics.sources.names.${ticket.source}`)}</span>
                  </p>
                  <p data-assignee="">{t('ticket.assignee', { name: ticket.assignee?.name ?? t('queues.unassigned') })}</p>
                </div>
              </div>
              <section className="flex flex-col gap-1 border-t border-border pt-3">
                <h3 className="font-semibold">{t('ticket.history.description')}</h3>
                <Markdown text={ticket.description} />
              </section>
              {previewMessages(ticket.timeline).map((message) => (
                <section
                  key={message.id}
                  data-internal={message.isInternal ? '' : undefined}
                  className={message.isInternal
                    ? 'flex flex-col gap-1 rounded-control border border-warning bg-warning-bg p-3'
                    : 'flex flex-col gap-1 border-t border-border pt-3'}
                >
                  <h3 className="font-semibold">
                    {message.isInternal ? (
                      <StatusLabel tone="orange"><LockKeyhole aria-hidden className="me-1 size-3" />{t('ticket.note')}</StatusLabel>
                    ) : t(message.authorType === 'client' ? 'queues.preview.lastClient' : 'queues.preview.last')}
                  </h3>
                  <p className="mb-1 flex flex-wrap justify-between gap-x-2 text-caption text-muted-foreground">
                    <span>{message.authorName ?? t(`ticket.authors.${message.authorType}`)}</span>
                    <span>{d.calendar(message.createdOn)}</span>
                  </p>
                  <Markdown text={message.body} />
                </section>
              ))}
              {ticket.hasEarlier && <p className="text-caption text-muted-foreground">{t('queues.preview.partial')}</p>}
            </>
          )}
        </CardContent>
      </Card>
  );
  return modal ? (
    <PeekDialog number={number} title={t('zc2.peek')} close={t('queues.preview.close')} href={'/' + await getLocale() + close}>{content}</PeekDialog>
  ) : (
    <aside data-preview-pane aria-label={t('queues.preview.label')} className="hidden min-w-0 wide:sticky wide:top-header wide:block wide:w-1/3 wide:shrink-0 wide:self-start">
      {content}
    </aside>
  );
}
