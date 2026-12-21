import { notFound } from 'next/navigation';
import { localizedTitle } from '@/i18n/page-metadata';
import { previewCare } from '@/modules/hdt/api/client-care';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { TextLink } from '@/ui/components/TextLink';
import { Card } from '@/ui/components/card';
import { PageHeader } from '@/ui/components/PageHeader';
import { careText, root } from '../view';

export const generateMetadata = localizedTitle('agent.clientCare.trial');

export default async function PreviewPage() {
  const ctx = await requireStaffActor();
  if (ctx.actor.staffRole !== 'admin') notFound();
  const { t, agent, signal, d } = await careText();
  const { rows, duty, inactive, control } = await previewCare(ctx);
  const zone = 'Asia/Tashkent';
  const date = (day?: string) => day ? d.date(new Date(day), zone) : t('missing');
  const pair = (expected: string, received?: string) => date(expected) + ' / ' + date(received);
  const activity = control.rules.seats || control.rules.logins;
  const affected = rows.filter((row) => row.issues.length).length;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PageHeader title={t('trial')} breadcrumbsLabel={agent('breadcrumbs')}
        breadcrumbs={[{ href: root, label: t('title') }, { label: t('trial') }]} />
      <p className="text-sm text-secondary-foreground">{t('trialHint')}</p>
      <Card className="grid min-w-0 gap-3 p-4" data-care-control="">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">{t('control.title')}</h2>
          <TextLink href={root + '/prevention'}>{t('control.files')}</TextLink>
        </div>
        <p className="wrap-anywhere text-sm">
          {t(control.enabled ? 'control.on' : 'control.off')} · {t('control.duty', { name: control.dutyName ?? t('missing') })}
          {' · '}{t('control.recipients', { admins: control.recipients, team: control.supervisors })}
        </p>
        {affected > 0 && <Alert>{t('control.incomplete', { count: affected })}</Alert>}
        <div className="grid gap-3 tablet:grid-cols-2">
          <div className="grid content-start gap-1 text-sm">
            <h3 className="font-semibold">{t('control.sources')}</h3>
            <p>{t('usage')} · {activity ? pair(control.expected, control.day) : t('control.disabled')}</p>
            <p>{t('control.compare')} · {control.rules.seats ? pair(control.baseline, control.previous) : t('control.disabled')}</p>
            <p>{t('schedule')} · {control.rules.calendar ? date(control.planned) : t('control.disabled')}</p>
          </div>
          <div className="grid content-start gap-1 text-sm">
            <h3 className="font-semibold">{t('control.jobs')}</h3>
            {control.jobs.map((job) => (
              <div key={job.name} className="flex flex-wrap items-center gap-2">
                <span>{t(job.name === 'care.due' ? 'control.due' : 'control.evaluate')} · {job.ok ? d.dateTime(job.ok, zone) : t('missing')}</span>
                <StatusLabel tone={job.status === 'ok' ? 'green' : job.status === 'failed' ? 'danger' : 'orange'}>
                  {t('control.' + job.status)}
                </StatusLabel>
              </div>
            ))}
          </div>
        </div>
        <p className="text-sm text-secondary-foreground">{t('control.hint')}</p>
      </Card>
      {!duty && <Alert>{t('trialDuty')}</Alert>}
      {!rows.length && <Alert>{t('noOrgs')}</Alert>}
      <div className="grid gap-3 tablet:grid-cols-3">
        {([[t('trialOrgs'), rows.length], [t('trialFlags'), rows.filter((r) => r.flags.length).length],
          [t('risk'), rows.filter((r) => r.risk).length]] as const).map(([label, n]) => (
          <Card key={label} className="p-4"><p className="text-sm text-secondary-foreground">{label}</p>
            <p className="text-base font-semibold tabular-nums">{n}</p></Card>
        ))}
      </div>
      {!!inactive && <Alert>{t('trialExcluded', { count: inactive })}</Alert>}
      {!!rows.length && <Card className="divide-y divide-border">
        {rows.sort((a, b) => b.flags.length - a.flags.length || a.name.localeCompare(b.name)).map((row) => (
          <div key={row.orgId} className="flex flex-col gap-2 p-4 tablet:flex-row tablet:items-center tablet:justify-between">
            <div className="min-w-0 wrap-anywhere">
              <p className="font-semibold">{row.name}</p>
              {!!row.issues.length && <p className="text-sm text-secondary-foreground">{row.issues.map((issue) => t('control.' + issue)).join(' · ')}</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              {row.flags.length ? row.flags.map((kind) => (
                <span key={kind} className="rounded-chip bg-selected px-3 py-1 text-sm text-selected-foreground">{signal(kind)}</span>
              )) : <span className="text-sm text-secondary-foreground">{t(row.issues.length ? 'control.limited' : 'trialNone')}</span>}
            </div>
          </div>
        ))}
      </Card>}
    </div>
  );
}
