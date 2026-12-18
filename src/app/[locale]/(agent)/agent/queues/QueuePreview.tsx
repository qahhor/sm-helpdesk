import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { getAgentTicket, isHdtError, queueHref, queueTicketHref, type QueueLocation, type QueueTarget } from '@/modules/hdt/api';
import type { StaffContext } from '@/modules/hdu/api';
import { buttonVariants } from '@/ui/components/button';
import { Card, CardContent } from '@/ui/components/card';
import { Markdown } from '@/ui/components/markdown';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { formatTicketRef } from '@/lib/ticket-ref';
import { PriorityBadge } from '@/ui/components/PriorityBadge';
import { TicketStatusLabel } from '@/ui/components/TicketStatusLabel';

// Обращение рядом со списком (UX-A-01): только на широком экране и только когда строка выбрана (стрелки или нажатие
// на строку); пустой колонки "выберите обращение" больше нет (план U1, решение 6; решение 0303). Полная страница по
// кнопке, "Закрыть" убирает панель. Просмотр рядом не отмечает визит: отметку ставит полная страница.

export async function QueuePreview({ number, location, staff }: { number: number; location: QueueLocation & Pick<QueueTarget, 'page' | 'after'>; staff: StaffContext }) {
  const t = await getTranslations('agent');
  const d = await getDates();
  const ticket = await getAgentTicket(staff, number).catch((error: unknown) => {
    // Номер из адреса, которого нет или который недоступен: панель говорит об этом, а не роняет страницу очереди.
    if (isHdtError(error)) return null;
    throw error;
  });
  const last = ticket?.timeline.filter((entry) => entry.type === 'message').at(-1);
  const close = queueHref(location, location.after ? { after: location.after } : { page: location.page });
  return (
    <aside data-preview-pane aria-label={t('queues.preview.label')} className="hidden wide:block wide:w-1/3 wide:shrink-0">
      <Card>
        <CardContent className="flex flex-col gap-3 pt-6">
          <Link href={close} className="self-end text-sm text-link underline-offset-2 hover:underline" data-preview-close="">
            {t('queues.preview.close')}
          </Link>
          {!ticket ? (
            <p className="text-sm text-muted-foreground">{t('queues.preview.missing')}</p>
          ) : (
            <>
              <h2 className="font-semibold">
                {formatTicketRef(ticket.number)} {ticket.title}
              </h2>
              <p className="flex flex-wrap items-center gap-2 text-sm">
                <TicketStatusLabel status={ticket.status} label={t(`queues.statuses.${ticket.status}`)} />
                <PriorityBadge priority={ticket.priority} />
                <span>{ticket.org?.name ?? ''}</span>
              </p>
              <Markdown text={ticket.description} />
              {last && last.type === 'message' && (
                <div className="flex flex-col gap-1 border-t border-border pt-3 text-sm" data-internal={last.isInternal ? '' : undefined}>
                  <p className="flex flex-wrap items-center gap-2 text-muted-foreground">
                    {/* Заметку клиент не видит: без отметки её легко принять за ответ клиенту (M3, мелкое 8). */}
                    {last.isInternal && <StatusLabel tone="orange">{t('ticket.note')}</StatusLabel>}
                    <span>
                      {last.authorName ?? t(`ticket.authors.${last.authorType}`)}, {d.calendar(last.createdOn)}
                    </span>
                  </p>
                  <Markdown text={last.body} />
                </div>
              )}
              <Link href={queueTicketHref(ticket.number, { ...location, dialogs: true }, location)} className={buttonVariants({ variant: 'primary' })}>
                {t('queues.view.open')}
              </Link>
              <Link href={queueTicketHref(ticket.number, location, location)} className={buttonVariants({ variant: 'secondary' })}>
                {t('queues.preview.open')}
              </Link>
            </>
          )}
        </CardContent>
      </Card>
    </aside>
  );
}
