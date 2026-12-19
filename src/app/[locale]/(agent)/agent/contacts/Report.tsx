import { getTranslations } from 'next-intl/server';
import type { StaffContext } from '@/modules/hdc/api';
import { contactReport } from '@/modules/hdt/api/contact-report';
import { isHdtError } from '@/modules/hdt/api/contacts';
import { Alert } from '@/ui/components/alert';
import { Card } from '@/ui/components/card';
import { Label } from '@/ui/components/label';
import { Input } from '@/ui/components/input';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { TextLink } from '@/ui/components/TextLink';
import { Choice, root, type View } from './view';
import { ExportReport } from './ExportReport';

export async function Report({ ctx, v, q }: { ctx: StaffContext; v: View; q: (key: string) => string | undefined }) {
  const { t, d, extra, org, owner, owners, orgs } = v;
  const stats = await getTranslations('agent.ccStats');
  const labels = await getTranslations('agent.ccExport');
  const date = (days: number) => new Date(+d.now + 5 * 3600000 - days * 86400000).toISOString().slice(0, 10);
  const filters = { from: q('from') ?? date(29), to: q('to') ?? date(0), orgId: q('orgId'), ownerId: q('ownerId') };
  const report = await contactReport(ctx, filters).catch((error) => {
    if (isHdtError(error) && error.code === 'invalid_input') return null;
    throw error;
  });
  const label = (value: number | null) => (value === null ? stats('none') : value + '%');
  const totals = report?.totals;
  return (
    <>
      <Card className="grid gap-3 p-4">
        <h2 className="font-semibold">
          {extra('report')} · {stats('period')}
        </h2>
        <form className="grid min-w-0 items-end gap-2 tablet:grid-cols-2 desktop:grid-cols-4">
          <input type="hidden" name="view" value="report" />
          {(['from', 'to'] as const).map((k) => (
            <Label key={k} className="grid gap-1">
              {stats(k)}
              <Input name={k} type="date" defaultValue={filters[k]} required />
            </Label>
          ))}
          <Choice name="orgId" label={t('org')} choices={orgs} value={filters.orgId} empty={t('all')} />
          <Choice name="ownerId" label={t('owner')} choices={owners} value={filters.ownerId} empty={t('all')} />
          <SubmitButton>{t('filter')}</SubmitButton>
        </form>
        {report && <ExportReport filters={filters} label={labels('download')} error={labels('failed')} />}
      </Card>
      {report && totals ? (
        <div className="grid min-w-0 items-start gap-3 desktop:grid-cols-3">
          <Card className="grid min-w-0 gap-2 p-4">
            <h2 className="font-semibold">{stats('plan')}</h2>
            <strong>
              {label(totals.plan)} · {totals.onTime}/{report.tasks.length}
            </strong>
            <p>
              {t('cancelled')} {totals.cancelled}
            </p>
            {report.tasks.map((r) => (
              <TextLink key={r.id} href={root + '?taskId=' + r.id + '&status=' + r.status}>
                {org(r.orgId)} · {d.dateTime(r.initialDueOn)} · {t(r.status)}
              </TextLink>
            ))}
          </Card>
          <Card className="grid min-w-0 gap-2 p-4">
            <h2 className="font-semibold">{stats('reach')}</h2>
            <strong>
              {label(totals.reach)} · {totals.reached}/{report.calls.length}
            </strong>
            <p>
              {stats('verified')} {label(totals.verified)}
            </p>
            <p>
              {stats('manual')} {label(totals.manual)}
            </p>
            {report.calls.map((r, i) => (
              <TextLink key={i} href={root + '?' + r.kind + '=' + r.id}>
                {org(r.orgId)} · {d.dateTime(r.at)} · {stats(r.verified ? 'verified' : 'manual')}
              </TextLink>
            ))}
          </Card>
          <Card className="grid min-w-0 gap-2 p-4">
            <h2 className="font-semibold">{stats('quality')}</h2>
            <strong>
              {label(totals.quality)} · {totals.graded}/{report.reviews.length}
            </strong>
            <p>
              {extra('disputed')} {totals.disputed} · {extra('insufficient')} {totals.insufficient}
            </p>
            {report.reviews.map((r) => (
              <TextLink key={r.id + r.agentId} href={root + '?id=' + r.id + '&agentId=' + r.agentId}>
                {owner(r.agentId)} · {t(r.channel)} · {extra(r.status)} {r.critical && extra('critical')} {label(r.score)}
              </TextLink>
            ))}
          </Card>
        </div>
      ) : (
        <Alert tone="danger">{t('invalid')}</Alert>
      )}
    </>
  );
}
