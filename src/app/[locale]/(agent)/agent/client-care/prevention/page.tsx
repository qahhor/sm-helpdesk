import { getTranslations } from 'next-intl/server';
import { CalendarClock, Users, PhoneCall, ListChecks } from 'lucide-react';
import { notFound } from 'next/navigation';
import { localizedTitle } from '@/i18n/page-metadata';
import { firstParam } from '@/lib/search-params';
import { headers, preventionDesk, warningQuality } from '@/modules/hdt/api/care-prevention';
import { isHdtError } from '@/modules/hdt/api/client-care';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Card } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { TextLink } from '@/ui/components/TextLink';
import { careText, root } from '../view';
import { FeedForm } from './FeedForm';
import { saveRules } from './actions';
import { Trends } from './Trends';

export const generateMetadata = localizedTitle('agent.clientCare.prevention');
const path = root + '/prevention';
const adminFields = ['upload','kind','usage','schedule','amounts','guide','source','count','date','file',
  'checkFile','confirmFile','version','partial','fileError','published','unchanged','stale','changed','invalid','checking'] as const;

export default async function Prevention({ searchParams }: PageProps<'/[locale]/agent/client-care/prevention'>) {
  const staff = await requireStaffActor();
  const admin = staff.actor.staffRole === 'admin';
  const data = await preventionDesk(staff).catch((error) => {
    if (isHdtError(error)) notFound();
    throw error;
  });
  const params = await searchParams;
  const { t, agent, signal, d } = await careText();
  const date = (v?: Date | string | null) => v ? d.date(new Date(v), 'Asia/Tashkent') : t('missing');
  const m = await getTranslations('agent.careReport');
  const selected = data.months.find((p) => p.period === firstParam(params.period)) ?? data.months[0];
  const quality = selected ? await warningQuality(staff, selected.period, selected.revision) : null;
  const groups = [
    { key: 'all', title: t('allClients'), Icon: Users, items: data.rows },
    { key: 'renew', title: t('upcoming'), Icon: CalendarClock, items: data.rows.filter((r) => r.step) },
    { key: 'calls', title: t('priorityCall'), Icon: PhoneCall, items: data.rows.filter((r) => r.call) },
    { key: 'repeat', title: t('repeats'), Icon: ListChecks, items: data.rows.filter((r) => r.repeats) },
  ];
  const group = groups.find((g) => g.key === params.view) ?? groups[0]!;
  const count = (key: string, size: number) => key === 'repeat' && !data.repeatsAvailable ? t('missing') : size;
  const result = firstParam(params.result);
  return <div className="grid min-w-0 gap-4">
    <PageHeader title={t('prevention')} breadcrumbsLabel={agent('breadcrumbs')}
      breadcrumbs={[{ href: root, label: t('title') }, { label: t('prevention') }]}
      action={<TextLink variant="standalone" href={root + '/report'}>{m('report')}</TextLink>} />
    {result === 'saved' && <Alert tone="success">{t('saved')}</Alert>}
    {(result === 'invalid' || result === 'stale') && <Alert tone="danger">{t(result)}</Alert>}
    {!data.enabled && <Alert>{admin ? t('trialOff') : t('disabled')}</Alert>}
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <p className="text-secondary-foreground">{t('deskHint')}</p>
      <TextLink href="#trends">{t('dynamics')}</TextLink>
    </div>
    <nav className="grid grid-cols-2 gap-2 laptop:grid-cols-4" aria-label={t('filters')}>
      {groups.map(({ key, title, Icon, items }) => <TextLink key={key} href={path + '?view=' + key + '#clients'}
        aria-current={key === group.key ? 'page' : undefined}
        className={'flex min-w-0 flex-col items-start gap-1 rounded-control border p-3 no-underline ' +
        (key === group.key ? 'border-primary bg-selected text-selected-foreground' : 'border-border bg-card text-foreground')}>
        <span className="flex w-full items-center justify-between gap-2"><Icon aria-hidden className="size-5" />
          <span className="text-base font-semibold tabular-nums">{count(key, items.length)}</span></span>
        <span className="wrap-anywhere text-sm">{title}</span>
      </TextLink>)}
    </nav>
    <Card className="grid min-w-0 gap-2 p-4">
      <h2 className="font-semibold">{t('freshness')}</h2>
      <p className="text-sm">{t('usage')} · {date(data.previous)} / {date(data.day)}</p>
      <p className="text-sm">{t('schedule')} · {date(data.planned)}</p>
      {data.stale && <Alert>{t('staleUsage')}</Alert>}
      {data.oldPlan && <Alert>{t('oldPlan')}</Alert>}
      {data.corrected && <Alert>{t('corrected')}</Alert>}
    </Card>
    {admin && <div className="grid min-w-0 items-start gap-3 tablet:grid-cols-2">
      <FeedForm labels={{ ...Object.fromEntries(adminFields.map((key) => [key, t(key)])) as Record<typeof adminFields[number],string>,
        reason: t('changeReason') }} heads={headers} />
      <details className="min-w-0 rounded-control border border-border bg-card px-4">
        <summary className="cursor-pointer py-3 font-semibold text-link">{t('rulesTitle')}</summary>
        <form action={saveRules} className="grid gap-3 pb-4">
          <p className="text-sm text-secondary-foreground">{t('rulesHint')}</p>
          {([['seats','declineRule'],['logins','no_login_14d'],['calendar','renewalSteps']] as const).map(([key,label]) =>
            <Label key={key} className="flex min-h-control items-center gap-2">
              <input type="checkbox" name={key} defaultChecked={data.config[key]} />{t(label)}
            </Label>)}
          <Label className="grid gap-2">{t('historyFrom')}<Input type="date" name="historyFrom" defaultValue={data.config.historyFrom} /></Label>
          <SubmitButton>{t('save')}</SubmitButton>
        </form>
      </details>
      {!!data.history.length && <details className="min-w-0 tablet:col-span-2">
        <summary className="cursor-pointer py-2 font-semibold text-link">{t('uploads')}</summary>
        {data.history.map((r) => <p key={r.kind + r.day + r.revision} className="wrap-anywhere border-b border-border py-2 text-sm">
          {r.day} · {t(r.kind)} · {r.source} · {t('version')} {r.revision} · {r.count} {r.reason}</p>)}
      </details>}
    </div>}
    <section id="clients" className="grid min-w-0 scroll-mt-header gap-3">
      <h2 className="text-base font-semibold">{group.title} · {count(group.key, group.items.length)}</h2>
      <div className="flex flex-wrap gap-2 text-sm text-secondary-foreground">
        {group.key === 'calls' ? t('queueHint') : t('onlyOrg')}
      </div>
      {group.key === 'repeat' && <p className="text-sm">{t('repeatHint')}</p>}
      {group.key === 'repeat' && !data.repeatsAvailable
        ? <Alert>{t('repeatsUnavailable')}</Alert>
        : !group.items.length && <Alert>{t('noMatches')}</Alert>}
      {group.items.map((r) => <Card key={r.orgId} id={'org-' + r.orgId} className="grid min-w-0 scroll-mt-header gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="min-w-0 wrap-anywhere font-semibold">
            <TextLink href={'/agent/organizations/' + r.orgId}>{r.name}</TextLink>
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            {r.category && <StatusLabel tone="gray">{r.category}</StatusLabel>}
            {!!r.open?.risk && <StatusLabel tone="danger">{t('risk')}</StatusLabel>}
            {r.call && <StatusLabel tone="blue">{t('priorityCall')}</StatusLabel>}
            {!!r.step && <StatusLabel tone="orange">{t('planDate')} · {date(r.due)}</StatusLabel>}
            {!r.open && data.enabled && (r.call || r.step) && <TextLink href={root + '?orgId=' + r.orgId + '&contact=1#new-case'}>{t('planContact')}</TextLink>}
            {r.open && <TextLink href={root + '/' + r.open.caseId}>{t('openCase')}</TextLink>}
          </div>
        </div>
        <dl className="grid min-w-0 grid-cols-2 gap-3 text-sm laptop:grid-cols-4">
          {[[t('seatCount'), [r.prior ?? '…', r.current ?? '…'].join(' → ') + (r.change == null ? '' : ' (' + r.change + '%)')],
            [t('lastLogin'), !r.login && r.quiet === 'yes' ? t('loginsUnknown') : date(r.login)], [t('lastContact'), date(r.lastContact)],
            [t('score'), r.advice.score == null ? t('missing') : r.advice.score + ' / 100']].map(([label,value]) =>
              <div key={label} className="min-w-0"><dt className="text-secondary-foreground">{label}</dt>
                <dd className="wrap-anywhere font-medium tabular-nums">{value}</dd></div>)}
        </dl>
        {!!r.signals.length && <p className="text-sm">{r.signals.map(signal).join(' · ')}</p>}
        <details className="min-w-0 border-t border-border pt-2">
          <summary className="cursor-pointer py-1 text-sm font-semibold text-link">{t('assistant')}</summary>
          <div className="grid gap-3 pt-2 text-sm">
            <p className="rounded-control bg-card-soft p-3">{t(r.advice.action)}</p>
            {r.drop === 'unknown' && <p>{t('seatCount')} · {t('noComparison')}</p>}
            {r.quiet === 'unknown' && <p>{t('lastLogin')} · {t('noObservation')}</p>}
            <p className="text-secondary-foreground">{t('scoreHint')}</p>
            {r.advice.score != null && !!r.advice.deductions.length && <p>{r.advice.deductions.map((d) => signal(d.kind) + ' (-' + d.points + ')').join(' · ')}</p>}
            <p>{t('repeats')} · {r.repeats ?? t('missing')}</p>
            {!!r.follow.length && <><h4 className="font-semibold">{t('follow')}</h4>
              <div className="grid gap-2 tablet:grid-cols-3">{r.follow.map((p) =>
                <span key={p.n}>+{p.n} · {date(p.date)} · {t(p.state)}</span>)}</div>
              <p className="text-secondary-foreground">{t('slice')}</p></>}
          </div>
        </details>
      </Card>)}
    </section>
    <Trends canExport={data.canExport} months={data.months} selected={selected} quality={quality} />
  </div>;
}
