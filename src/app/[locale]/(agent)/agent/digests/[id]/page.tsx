import {AlarmClock, ArrowLeft, ArrowRightLeft, Bot, CalendarDays, CheckCheck, Inbox, Ticket} from 'lucide-react';
import {notFound} from 'next/navigation';
import {getFormatter, getTranslations} from 'next-intl/server';
import {getDates} from '@/i18n/dates';
import {Link} from '@/i18n/navigation';
import {localizedTitle} from '@/i18n/page-metadata';
import {firstParam} from '@/lib/search-params';
import {digestCard} from '@/modules/hda/api/digests';
import {requireStaffActor} from '@/modules/hdu/api';
import {cn} from '@/ui/cn';
import {AgentMark} from '@/ui/components/AgentMark';
import {Alert} from '@/ui/components/alert';
import {PageHeader} from '@/ui/components/PageHeader';
import {StatusLabel} from '@/ui/components/StatusLabel';
import {SubmitButton} from '@/ui/components/SubmitButton';
import {TicketRef} from '@/ui/components/TicketRef';
import {markReviewedAction} from '../actions';
import {digestFilters, digestHref, digestQuery, type DigestSearch} from '../filters';

export const generateMetadata = localizedTitle('agent.digests.title');

const stats = [
  {key:'new_tickets', icon:Inbox, tone:'text-label-blue-fg'},
  {key:'ai_resolved', icon:Bot, tone:'text-label-teal-fg'},
  {key:'handed_off', icon:ArrowRightLeft, tone:'text-label-purple-fg'},
  {key:'sla_risk', icon:AlarmClock, tone:'text-label-orange-fg'},
] as const;

export default async function DigestPage({params, searchParams}: {
  params: Promise<{id:string}>;
  searchParams: Promise<DigestSearch>;
}) {
  const staff = await requireStaffActor();
  const card = await digestCard(staff, (await params).id);
  if (!card) notFound();
  const [t,s,d,format,search] = await Promise.all([
    getTranslations('agent'),getTranslations('agent.digests'),getDates(),getFormatter(),searchParams,
  ]);
  const filters = digestFilters(search);
  const back = digestHref(filters);
  const result = firstParam(search.result);
  const reviewed = card.status === 'reviewed';
  const numbers = stats.flatMap(stat => {
    const value = card.numbers[stat.key];
    return value === undefined ? [] : [{...stat, value}];
  });
  const period = card.periodFrom && card.periodTo
    ? s('period', {period:d.range(card.periodFrom,card.periodTo,{time:true})})
    : card.periodFrom ? s('desk.from',{date:d.dateTime(card.periodFrom)})
      : card.periodTo ? s('desk.to',{date:d.dateTime(card.periodTo)}) : null;
  return (
    <>
      <PageHeader title={card.title} breadcrumbs={[
        {label:t('nav.groups.analytics')},{label:s('title'),href:back},{label:s(`kinds.${card.kind}`)},
      ]} breadcrumbsLabel={t('breadcrumbs')}/>
      <div className="@container grid min-w-0 gap-4" data-testid="agent-digest">
        {reviewed && result === 'reviewed' && <Alert tone="success">{s('done')}</Alert>}
        {result?.startsWith('error-') && <Alert tone="danger">{s('error')}</Alert>}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-secondary-foreground">
          {reviewed ? <>
            <StatusLabel tone="green">{s('statuses.reviewed')}</StatusLabel>
            <span>{s('author')}</span>
          </> : <AgentMark label={t('aiStaff.mark')} className="whitespace-normal"/>}
          <span>{s('createdOn',{time:d.dateTime(card.createdOn)})}</span>
          {period && <span className="inline-flex min-w-0 items-center gap-2">
            <CalendarDays aria-hidden className="size-4 shrink-0"/>{period}
          </span>}
          <span className="text-xs text-muted-foreground">{d.timeZone}</span>
        </div>
        {numbers.length > 0 && <section className="grid min-w-0 gap-2" aria-labelledby="digest-stats">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="digest-stats" className="text-sm font-semibold">{s('desk.stats')}</h2>
            <span className="text-xs text-muted-foreground">{s('desk.source')}</span>
          </div>
          <dl className={cn('grid min-w-0 gap-3', numbers.length>1 && 'grid-cols-2',
            numbers.length===4 && '@2xl:grid-cols-4',numbers.length===3 && '@xl:grid-cols-3')}>
            {numbers.map(({key,icon:Icon,tone,value}) => (
              <div key={key} data-digest-stat={key}
                className="flex min-w-0 flex-col justify-between gap-2 rounded-card border border-border bg-card p-3 @2xl:p-4">
                <dt className="flex items-start gap-2 text-sm font-medium wrap-anywhere">
                  <Icon aria-hidden className={cn('mt-0.5 hidden size-4 shrink-0 @sm:block',tone)}/>{s(`desk.labels.${key}`)}
                </dt>
                <dd className={cn('text-figure font-semibold tabular-nums wrap-anywhere', value ? tone : 'text-muted-foreground')}>
                  {format.number(value)}
                </dd>
              </div>
            ))}
          </dl>
        </section>}
        <article className="min-w-0 rounded-card border border-border bg-card">
          <div className="grid gap-3 p-4 @2xl:p-6">
            <h2 className="font-semibold">{s('desk.read')}</h2>
            {/* Текст от агента всегда выводится как текст, без HTML, разметки и активных ссылок. */}
            <p data-agent-text="" className="max-w-prose leading-relaxed whitespace-pre-wrap wrap-anywhere">{card.body}</p>
          </div>
          {card.ticketNumbers.length > 0 && <section className="grid gap-2 border-t border-border p-4 @2xl:px-6">
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              <Ticket className="size-4 text-link" aria-hidden/>{s('desk.related')} · {format.number(card.ticketNumbers.length)}
            </h3>
            <ul className="flex flex-wrap gap-2">
              {card.ticketNumbers.map(n => <li key={n}>
                <TicketRef number={n} className="inline-flex min-h-control-small items-center rounded-control border border-border px-3 text-sm hover:bg-selected"/>
              </li>)}
            </ul>
          </section>}
        </article>
        <div className="flex flex-col-reverse gap-3 @xl:flex-row @xl:items-center @xl:justify-between">
          <Link data-digests-back href={back} prefetch={false}
            className="inline-flex min-h-control items-center gap-2 text-sm font-medium text-link hover:underline">
            <ArrowLeft className="size-4" aria-hidden/>{s('desk.back')}
          </Link>
          {reviewed ? card.reviewedOn && <p className="inline-flex items-center gap-2 text-sm text-label-teal-fg">
            <CheckCheck aria-hidden className="size-4"/>{s('reviewedOn',{time:d.dateTime(card.reviewedOn)})}
          </p> : <form action={markReviewedAction} className="flex flex-col gap-2 @xl:flex-row @xl:items-center @xl:gap-3">
            <input type="hidden" name="id" value={card.id}/>
            <input type="hidden" name="filters" value={digestQuery(filters).toString()}/>
            <span className="text-xs text-muted-foreground">{s('desk.reviewHelp')}</span>
            <SubmitButton><CheckCheck aria-hidden className="size-4"/>{s('review')}</SubmitButton>
          </form>}
        </div>
      </div>
    </>
  );
}
