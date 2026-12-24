import { Link2, Search } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { formatTicketRef, ticketPath } from '@/lib/ticket-ref';
import { problemRef, type ProblemStatus } from '@/modules/hdp/api';
import { canLinkProblem, problemLinkOptions } from '@/modules/hdp/api/links';
import { problemTickets } from '@/modules/hdp/api/problems';
import type { requireStaffActor } from '@/modules/hdu/api';
import { ticketStatusTone } from '@/ui/ticket-status';
import { Card } from '@/ui/components/card';
import { ConfirmDialog } from '@/ui/components/ConfirmDialog';
import { Input } from '@/ui/components/input';
import { Pagination } from '@/ui/components/Pagination';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { TicketRef } from '@/ui/components/TicketRef';
import { SectionTitle } from '@/ui/components/typography';
import { setTicketLinkAction } from '../actions';
import { problemHref, queueQuery, type Queue } from '../queue';

type Ticket = Awaited<ReturnType<typeof problemTickets>>['items'][number];

export async function TicketDesk({ staff, number, status, queue, find, after }: {
  staff: Awaited<ReturnType<typeof requireStaffActor>>;
  number: number;
  status: ProblemStatus;
  queue: Queue;
  find: string;
  after?: string;
}) {
  const s = await getTranslations('agent.problems');
  const t = await getTranslations('agent.problems.desk');
  const ts = await getTranslations('agent.queues');
  const c = await getTranslations('common');
  const d = await getDates();
  const editable = canLinkProblem(staff) && status !== 'draft' && status !== 'closed';
  const tickets = await problemTickets(staff, { number, after, q: find });
  const options = editable && find ? await problemLinkOptions(staff, { number, q: find }) : [];
  const back = queueQuery(queue);
  const base = problemHref(queue, number, 'tickets');
  const filtered = find ? base + '&find=' + encodeURIComponent(find) : base;

  function rows(items: Ticket[], linked: boolean) {
    return (
      <ul className="divide-y divide-border" data-testid={linked ? 'problem-tickets' : 'problem-options'}>
        {items.map((row) => (
          <li key={row.number} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 py-3 last:pb-0" data-ticket={row.number}>
            <div className="min-w-0 flex-1 basis-60">
              <div className="mb-1 flex flex-wrap items-center gap-2">
                <TicketRef number={row.number} />
                <StatusLabel tone={ticketStatusTone(row.status)}>{ts(`statuses.${row.status}`)}</StatusLabel>
              </div>
              <Link href={ticketPath(row.number)} className="rounded-control text-sm font-semibold wrap-anywhere hover:text-link hover:underline focus-visible:ring-2 focus-visible:ring-ring">{row.title}</Link>
              <div className="mt-1 flex flex-wrap gap-x-3 text-caption wrap-anywhere text-secondary-foreground">
                <span>{row.orgName}</span><span>{d.dateTime(row.createdOn)}</span>
              </div>
            </div>
            {editable && (linked ? (
              <ConfirmDialog action={setTicketLinkAction} triggerVariant="ghost" size="small" className="ms-auto self-center text-secondary-foreground"
                fields={{ number: String(number), ticketNumber: String(row.number), mode: 'unlink', back, find }}
                labels={{ open: t('unlink'), title: t('unlinkTitle', { ticket: formatTicketRef(row.number), problem: problemRef(number) }),
                  text: t('unlinkHint'), confirm: t('unlink'), cancel: s('confirm.cancel'), close: s('confirm.close') }} />
            ) : (
              <form action={setTicketLinkAction}>
                <input type="hidden" name="number" value={number} />
                <input type="hidden" name="ticketNumber" value={row.number} />
                <input type="hidden" name="mode" value="link" />
                <input type="hidden" name="find" value={find} />
                <input type="hidden" name="back" value={back} />
                <SubmitButton size="small" variant="secondary">
                  <Link2 aria-hidden className="size-4" />{t('link')}<span className="sr-only"> {formatTicketRef(row.number)}</span>
                </SubmitButton>
              </form>
            ))}
          </li>
        ))}
      </ul>
    );
  }

  return (
    <>
      <Card className="flex min-w-0 flex-col gap-2 p-4">
        <form key={filtered} method="get" role="search" aria-label={t('lookup')} className="flex min-w-0 flex-wrap items-center gap-2">
          <input type="hidden" name="tab" value="tickets" />
          {back && <input type="hidden" name="back" value={back} />}
          <label className="sr-only" htmlFor="problem-find">{t('lookup')}</label>
          <Input id="problem-find" name="find" defaultValue={find} type="search" maxLength={200} className="min-w-0 flex-1 basis-40" placeholder={t('lookup')} />
          <SubmitButton className="h-field"><Search aria-hidden className="size-4" /><span className="max-tablet:sr-only">{t('search')}</span></SubmitButton>
          {find && <Link href={base} className="text-sm text-link hover:underline">{t('reset')}</Link>}
        </form>
        <p className="text-caption text-secondary-foreground">{editable ? t('lookupHint') : t('linkedOnly')}</p>
      </Card>
      {editable && find && (
        <Card className="p-4">
          <SectionTitle>{t('options')}</SectionTitle>
          {options.length ? rows(options, false) : <p className="mt-2 text-sm text-secondary-foreground">{t('noOptions')}</p>}
        </Card>
      )}
      <Card className="p-4">
        <SectionTitle>{t('linked')}</SectionTitle>
        {tickets.items.length ? rows(tickets.items, true) : <p className="mt-2 text-sm text-secondary-foreground">{find ? t('noLinked') : s('tickets.none')}</p>}
        {(tickets.next || after) && (
          <div className="mt-3">
            <Pagination label={s('tickets.pages')}
              labels={{ prev: c('pagination.prev'), next: c('pagination.next'), first: c('pagination.first'), page: c.raw('pagination.page') as string }}
              firstHref={after ? filtered : undefined} nextHref={tickets.next ? filtered + '&after=' + tickets.next : undefined} />
          </div>
        )}
      </Card>
    </>
  );
}
