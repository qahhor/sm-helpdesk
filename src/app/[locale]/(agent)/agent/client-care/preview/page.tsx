import { notFound } from 'next/navigation';
import { localizedTitle } from '@/i18n/page-metadata';
import { previewCare } from '@/modules/hdt/api/client-care';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Card } from '@/ui/components/card';
import { PageHeader } from '@/ui/components/PageHeader';
import { careText, root } from '../view';

export const generateMetadata = localizedTitle('agent.clientCare.trial');

export default async function PreviewPage() {
  const ctx = await requireStaffActor();
  if (ctx.actor.staffRole !== 'admin') notFound();
  const { t, agent, signal } = await careText();
  const { rows, duty, inactive } = await previewCare(ctx);
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PageHeader title={t('trial')} breadcrumbsLabel={agent('breadcrumbs')}
        breadcrumbs={[{ href: root, label: t('title') }, { label: t('trial') }]} />
      <p className="text-sm text-secondary-foreground">{t('trialHint')}</p>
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
            <span className="min-w-0 wrap-anywhere font-semibold">{row.name}</span>
            <div className="flex flex-wrap gap-2">
              {row.flags.length ? row.flags.map((kind) => (
                <span key={kind} className="rounded-chip bg-selected px-3 py-1 text-sm text-selected-foreground">{signal(kind)}</span>
              )) : <span className="text-sm text-secondary-foreground">{t('trialNone')}</span>}
            </div>
          </div>
        ))}
      </Card>}
    </div>
  );
}
