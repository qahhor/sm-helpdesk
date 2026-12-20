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
  const plus = await getTranslations('agent.ccPlus');
  const stats = await getTranslations('agent.ccStats');
  const metrics = await getTranslations('agent.ccMetrics');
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
            {report.campaigns.length > 0 && <details><summary>{plus('campaigns')}</summary>
              {report.campaigns.map(s => <div key={s.id}>
                <TextLink href={root+'?campaignId='+s.id}>{s.id.slice(-8)} · {t('done')} {s.done}/{s.total} · {t('verify')} {s.verify}</TextLink>
                <p>{stats('plan')} {label(100*s.onTime/s.total)}</p>
              </div>)}
            </details>}
            {report.tasks.map((r) => (
              <TextLink key={r.id} href={root + '?taskId=' + r.id + '&status=' + r.status}>
                {org(r.orgId)} · {d.dateTime(r.initialDueOn)} · {t(r.status)}
              </TextLink>
            ))}
            <p>
              {metrics('organizations')} {label(report.operations.reachOrganizations)} · {report.operations.contacted}/
              {report.operations.organizations}
            </p>
            <h3 className="font-semibold">{metrics('promises')}</h3>
            <p>
              {label(report.operations.kept)} · {metrics('total')} {report.operations.promises}
            </p>
            <p>
              {metrics('moved')} {report.operations.rescheduled} · {t('overdue')} {report.operations.overdue} · {t('cancelled')}{' '}
              {report.operations.cancelled}
            </p>
            {report.promises.map((p) => (
              <TextLink key={p.id} href={root + '?taskId=' + p.taskId}>
                {org(p.orgId)} · {d.dateTime(p.due)} · {d.dateTime(p.current)}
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
            {report.calls.map((r) => (
              <TextLink key={r.eventId ?? r.id} href={root + '?' + r.kind + '=' + r.id}>
                {org(r.orgId)} · {owner(r.actorId)} · {d.dateTime(r.at)} · {stats(r.verified ? 'verified' : 'manual')}
              </TextLink>
            ))}
            <h3 className="font-semibold">
              {metrics('excluded')} · {report.exceptions.length}
            </h3>
            {report.exceptions.map((e) => (
              <TextLink key={e.eventId} href={root + '?taskId=' + e.id}>
                {org(e.orgId)} · {owner(e.actorId)} · {d.dateTime(e.at)} · {t(e.outcome)}
              </TextLink>
            ))}
          </Card>
          <Card className="grid min-w-0 gap-2 p-4">
            <h2 className="font-semibold">{stats('quality')}</h2>
            <p>
              {metrics('coverage')} {label(report.operations.reviewCoverage)} · {metrics('total')} {report.operations.pairs}
            </p>
            <p>
              {extra('critical')} {report.operations.critical}
            </p>
            <strong>
              {label(totals.quality)} · {totals.graded}/{report.reviews.length}
            </strong>
            <p>
              {extra('disputed')} {totals.disputed} · {extra('insufficient')} {totals.insufficient}
            </p>
            {report.trend.length > 0 && <details><summary>{plus('trend')}</summary>
              {report.trend.map(r => <p key={r.month+r.agent+r.channel}>
                {r.month} · {owner(r.agent)} · {t(r.channel)} · {r.average}% · {plus('published')} {r.count} · {extra('critical')} {r.critical}
              </p>)}
            </details>}
            {report.reviews.map((r) => (
              <TextLink key={r.id + r.agentId} href={root + '?id=' + r.id + '&agentId=' + r.agentId}>
                {owner(r.agentId)} · {t(r.channel)} · {extra(r.status)} {r.critical && extra('critical')} {label(r.score)}
              </TextLink>
            ))}
            <h3 className="font-semibold">{metrics('lists')}</h3>
            <p>
              {metrics('opening')} {label(report.operations.opening)} · {metrics('closing')} {label(report.operations.closing)} ·{' '}
              {metrics('exceptions')} {report.operations.skipped}
            </p>
            <details>
              <summary className="cursor-pointer">
                {metrics('total')} {report.checks.length}
              </summary>
              <div className="grid gap-2">
                {report.checks.map((c) => (
                  <TextLink key={c.id} href={root + '?id=' + c.id}>
                    {org(c.orgId)} · {metrics('opening')} {label(c.opening ? 100 : 0)} · {metrics('closing')}{' '}
                    {label(c.closing ? 100 : 0)}
                  </TextLink>
                ))}
              </div>
            </details>
          </Card>
        </div>
      ) : (
        <Alert tone="danger">{t('invalid')}</Alert>
      )}
    </>
  );
}
