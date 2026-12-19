import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { localizedTitle } from '@/i18n/page-metadata';
import { Link } from '@/i18n/navigation';
import { formatTicketRef, ticketPath } from '@/lib/ticket-ref';
import { isHdtError, TICKET_SOURCES } from '@/modules/hdt/api';
import { shiftBoard, topicReport } from '@/modules/hdt/api/shift';
import { requireStaffActor } from '@/modules/hdu/api';
import { Input } from '@/ui/components/input';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { PageTitle, SectionTitle } from '@/ui/components/typography';
import { shiftAction } from './actions';

export const generateMetadata = localizedTitle('agent.zc4.title');
const path = '/agent/queues/shift';

export default async function Shift({ searchParams }: { searchParams: Promise<{ topic?: string; saved?: string; error?: string }> }) {
  const staff = await requireStaffActor();
  const admin = staff.actor.staffRole === 'admin';
  if (!admin && staff.actor.staffRole !== 'care') notFound();
  const [board, t, a, params] = await Promise.all([shiftBoard(staff), getTranslations('agent.zc4'), getTranslations('agent'), searchParams]);
  const selected = params.topic ?? board.topics[0]?.id;
  const report = selected ? await topicReport(staff, selected).catch((error: unknown) => {
    if (isHdtError(error)) notFound();
    throw error;
  }) : null;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 py-4 text-sm">
      <Link href="/agent/queues" className="font-medium text-link hover:underline">{a('queues.title')}</Link>
      <PageTitle>{t('title')}</PageTitle>
      {params.error ? <p role="alert" className="text-destructive">{t('error')}</p>
        : params.saved && <p role="status" className="rounded-control bg-selected p-3 text-selected-foreground">{t('saved')}</p>}
      <div className={report ? 'grid grid-cols-1 items-start gap-4 laptop:grid-cols-3' : 'w-full max-w-2xl'}>
        <section className="flex min-w-0 flex-col gap-3 rounded-card border border-border bg-card p-4">
          <SectionTitle>{t('topics')}</SectionTitle>
          {board.topics.map((topic) => <Link key={topic.id} href={path + '?topic=' + topic.id} prefetch={false}
            aria-current={topic.id === selected ? 'page' : undefined}
            className="rounded-control px-3 py-2 font-semibold text-link wrap-anywhere hover:bg-card-soft aria-current:bg-selected">{topic.name}</Link>)}
          <form action={shiftAction} className="flex flex-col gap-3 border-t border-border pt-4">
            <input type="hidden" name="kind" value="topic" />
            <label className="flex flex-col gap-1">{t('name')}<Input name="name" required maxLength={80} /></label>
            <label className="flex flex-col gap-1">{t('terms')}<Input name="terms" required minLength={2} maxLength={350} placeholder={t('example')} /></label>
            <p className="text-secondary-foreground">{t('hint')}</p>
            <SubmitButton>{t('watch')}</SubmitButton>
          </form>
        </section>
        {report && <section className="flex min-w-0 flex-col gap-4 rounded-card border border-border bg-card p-4 laptop:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SectionTitle className="wrap-anywhere">{report.name}</SectionTitle>
            <form action={shiftAction}>
              <input type="hidden" name="kind" value="remove" /><input type="hidden" name="id" value={selected} />
              <SubmitButton size="small" variant="ghost">{t('remove')}</SubmitButton>
            </form>
          </div>
          <p className="text-secondary-foreground wrap-anywhere">{report.terms}</p>
          <dl className="grid grid-cols-2 gap-3">
            {(['current', 'previous'] as const).map((period) => <div key={period} className="rounded-control bg-card-soft p-3">
              <dt>{t(period)}</dt><dd className="text-page-title font-semibold tabular-nums">{report[period]}</dd>
            </div>)}
          </dl>
          <SectionTitle as="h3" size="sub">{t('matches')}</SectionTitle>
          {!report.tickets.length && <p>{t('none')}</p>}
          <ul className="divide-y divide-border">{report.tickets.map((ticket) => <li key={ticket.number}>
            <Link href={ticketPath(ticket.number)} prefetch={false} className="flex flex-col gap-1 rounded-control px-2 py-3 hover:bg-card-soft">
              <span className="font-semibold text-link wrap-anywhere">{formatTicketRef(ticket.number)} · {ticket.title}</span>
              <span className="text-xs text-secondary-foreground">{t(ticket.recent ? 'current' : 'previous')}{ticket.ai && ' · ' + t('ai')}</span>
            </Link>
          </li>)}</ul>
        </section>}
      </div>
      {admin && <section id="limits" className="flex scroll-mt-header flex-col gap-3 rounded-card border border-border bg-card p-4">
        <SectionTitle>{t('limits')}</SectionTitle>
        <p className="text-secondary-foreground">{t('limitHint')}</p>
        <form action={shiftAction} className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="kind" value="limit" />
          <label className="flex min-w-0 flex-1 flex-col gap-1 max-laptop:basis-full">{t('staff')}<Select name="userId" required defaultValue="">
            <option disabled value="">{t('staff')}</option>
            {board.staff.map((person) => <option key={person.userId} value={person.userId}>{person.name}</option>)}
          </Select></label>
          <label className="flex min-w-0 flex-col gap-1">{t('source')}<Select name="source">
            {TICKET_SOURCES.filter((s) => s !== 'test').map((source) => <option value={source} key={source}>{a(`metrics.sources.names.${source}`)}</option>)}
          </Select></label>
          <label className="flex min-w-0 flex-col gap-1">{t('capacity')}<Input name="capacity" type="number" min={1} max={500} required /></label>
          <SubmitButton>{t('set')}</SubmitButton>
        </form>
        {board.limits.map((limit) => <form key={limit.userId + limit.source} action={shiftAction} className="flex flex-wrap items-center gap-3 border-t border-border pt-3">
          <input type="hidden" name="kind" value="limit" /><input type="hidden" name="clear" value="yes" />
          <input type="hidden" name="userId" value={limit.userId} /><input type="hidden" name="source" value={limit.source} />
          <span className="font-semibold">{board.staff.find((person) => person.userId === limit.userId)?.name ?? t('removed')}</span>
          <span>{a(`metrics.sources.names.${limit.source}`)}</span>
          <span className="me-auto tabular-nums">{t('load')} · {limit.load} / {limit.capacity}</span>
          <SubmitButton variant="secondary" size="small">{t('clear')}</SubmitButton>
        </form>)}
      </section>}
    </div>
  );
}
