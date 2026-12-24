import { AlarmClock, CalendarDays, ChevronDown, Search, SlidersHorizontal, UserRound, X } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { contactResults, goals } from '@/modules/hdt/api/contacts';
import { Card } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { toSupportInput } from '../../../datetime-input';
import { deskHref } from './desk';
import { Choice, root, type View } from './view';

export async function Filters({ v, params }: { v: View; params: URLSearchParams }) {
  const { board, t, d, options, org, owner, orgs } = v;
  const detail = await getTranslations('agent.ccDetail');
  const get = (k: string) => params.get(k) || undefined;
  const wrap = get('view') === 'wrap';
  const today = toSupportInput(d.now).slice(0, 10);
  const me = board.current.userId;
  const mine = !!get('mine') || get('ownerId') === me;
  const overdue = get('status') === 'overdue';
  const dueToday = get('day') === today;
  const quick = [
    { Icon: UserRound, label: t('mine'), active: mine, href: deskHref(params, { mine: mine ? '' : '1', ownerId: '' }) },
    { Icon: AlarmClock, label: t('overdue'), active: overdue, href: deskHref(params, { status: overdue ? '' : 'overdue' }) },
    { Icon: CalendarDays, label: t('desk.today'), active: dueToday, href: deskHref(params, { day: dueToday ? '' : today }) },
  ];
  const reset = wrap ? root + '?view=wrap' : root;
  const fixed = ['personId', 'ticketId', 'callId', 'campaignId', 'view'];
  const locked = fixed.some(k => k !== 'view' && get(k));
  const labels: Record<string,string> = {
    goal: t('goal'), result: detail('result'), day: t('desk.due'), category: detail('category'),
    status: t('desk.filterTask'), contactLanguage: detail('language'), channel: t('desk.channel'),
    orgId: t('org'), personId: t('desk.person'), campaignId: t('campaigns'), ticketId: t('ticket'),
    callId: t('desk.call'), ownerId: t('owner'),
  };
  const selected = Array.from(params).filter(([k]) => labels[k] && !(k === 'status' && overdue)
    && !(k === 'day' && dueToday) && !(k === 'ownerId' && mine));
  function description(k: string, value: string) {
    if (fixed.includes(k)) return labels[k];
    if (k === 'orgId') return org(value);
    if (k === 'ownerId') return owner(value);
    if (k === 'category' || k === 'contactLanguage') return labels[k] + ' · ' + value.toUpperCase();
    if (k === 'day') return d.date(new Date(value + 'T12:00:00+05:00'));
    return value === 'accepted' ? labels[k] : t(value);
  }
  return (
    <Card className="grid min-w-0 gap-3 p-3 tablet:p-4">
      <form key={params.toString()} role="search" className="flex min-w-0 flex-wrap items-start gap-x-2 gap-y-3">
        {fixed.map(name => get(name) && <input key={name} type="hidden" name={name} value={get(name)} />)}
        <div className="flex min-w-0 basis-full flex-wrap items-center gap-2">
          <Label className="relative min-w-0 flex-1 basis-40 tablet:basis-64">
            <span className="sr-only">{t('desk.search')}</span>
            <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input type="search" name="search" maxLength={100} defaultValue={get('search')} placeholder={t('desk.hint')}
              className="min-w-0 ps-9 max-tablet:text-xs" />
          </Label>
          <SubmitButton aria-label={t('filter')} className="max-tablet:px-3">
            <Search aria-hidden className="size-4 tablet:hidden" /><span className="max-tablet:sr-only">{t('filter')}</span>
          </SubmitButton>
          {params.size > Number(wrap) && <Link href={reset} className="inline-flex min-h-control-small items-center gap-1 text-sm font-medium text-link hover:underline">
            <X aria-hidden className="size-4" />{t('reset')}
          </Link>}
        </div>
        <div className="flex min-w-0 flex-1 basis-44 flex-wrap items-center gap-2" role="group" aria-label={t('desk.quick')}>
          {quick.slice(0,wrap ? 1 : 3).map(({ Icon, label, active, href }) => (
            <Link key={label} href={href} aria-current={active ? 'true' : undefined}
              className={'inline-flex min-h-control-small items-center gap-1.5 rounded-chip border px-2 text-xs font-medium tablet:px-3 ' +
                (active ? 'border-primary bg-selected text-selected-foreground' : 'border-border hover:border-ring hover:bg-card-soft')}>
              <Icon aria-hidden className={'size-4 ' + (Icon === AlarmClock ? 'text-destructive-on-bg' : 'text-link')} />{label}
            </Link>
          ))}
          {selected.map(([k,value]) => (
            <Link key={k} href={deskHref(params, { [k]: '', ...(k === 'orgId' ? { ticketId:'', callId:'' } : {}) })}
              className="inline-flex min-h-control-small max-w-full items-center gap-1 rounded-chip bg-selected px-2 text-xs font-medium wrap-anywhere text-selected-foreground hover:underline">
              <span className="sr-only">{t('reset')} {labels[k]}</span>{description(k,value)}<X aria-hidden className="size-3.5 shrink-0" />
            </Link>
          ))}
        </div>
        <details className="group ms-auto min-w-0 open:basis-full">
          <summary className="flex min-h-control-small w-fit cursor-pointer list-none items-center gap-2 rounded-control text-sm font-medium text-link hover:underline focus-visible:ring-2 focus-visible:ring-ring">
            <SlidersHorizontal aria-hidden className="size-4" />{t('desk.filters')}
            <ChevronDown aria-hidden className="hidden size-4 group-open:rotate-180 tablet:block" />
          </summary>
          <div className="mt-2 grid min-w-0 items-end gap-3 border-t border-border pt-3 tablet:grid-cols-2 desktop:grid-cols-3">
            {locked ? get('orgId') && <input type="hidden" name="orgId" value={get('orgId')} /> :
              <Choice name="orgId" label={t('org')} choices={orgs} value={get('orgId')} empty={t('desk.allOrg')} />}
            <Choice name="ownerId" label={t('owner')} choices={board.names.map(p => [p.userId,p.name])} value={mine ? me : get('ownerId')} empty={t('desk.noOwner')} />
            <Choice name="goal" label={t('goal')} choices={options(goals)} value={get('goal')} empty={t('all')} />
            <Choice name="channel" label={t('desk.channel')} choices={options(['phone','chat'])} value={get('channel')} empty={t('all')} />
            <Choice name="category" label={detail('category')} choices={['A','B','C','D'].map(c => [c,c])} value={get('category')} empty={t('all')} />
            <Choice name="status" label={t('desk.filterTask')} choices={options(['ready','scheduled','verify','overdue','done','cancelled'])}
              value={get('status')} empty={get('result') ? t('desk.filterAll') : t('open')} />
            <Choice name="contactLanguage" label={detail('language')} choices={['ru','uz','en'].map(l => [l,l.toUpperCase()])} value={get('contactLanguage')} empty={t('all')} />
            <Choice name="result" label={detail('result')} choices={options(contactResults)} value={get('result')} empty={t('all')} />
            <Label className="grid min-w-0 gap-1">{detail('day')}<Input name="day" type="date" defaultValue={get('day')} /></Label>
          </div>
          <SubmitButton className="mt-3">{t('filter')}</SubmitButton>
        </details>
      </form>
      {!get('orgId') && !locked && board.matches.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border pt-2 text-sm">
          <span className="text-secondary-foreground">{t('desk.choose')}</span>
          {board.matches.map(id => <Link key={id} className="inline-flex min-h-control-small items-center font-medium wrap-anywhere text-link hover:underline"
            href={deskHref(params,{ orgId:id, search:'' })}>{org(id)}</Link>)}
        </div>
      )}
    </Card>
  );
}
