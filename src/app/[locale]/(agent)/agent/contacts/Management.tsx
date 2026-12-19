import type { StaffContext } from '@/modules/hdc/api';
import { getTranslations } from 'next-intl/server';
import { listScripts } from '@/modules/hdr/api/contact-scripts';
import { listCampaigns } from '@/modules/hdt/api/contact-campaigns';
import { Card } from '@/ui/components/card';
import { Label } from '@/ui/components/label';
import { Input } from '@/ui/components/input';
import { TextLink } from '@/ui/components/TextLink';
import { Form } from './Form';
import { Check, Choice, Due, Fields, Goal, root, Text, type View } from './view';

export async function Campaigns({ ctx, v, focus }: { ctx: StaffContext; v: View; focus?: string }) {
  const w = await getTranslations('agent.ccWork');
  const reason = (key: string) => (['csv', 'person', 'deadline', 'purpose'].includes(key) ? w(key) : extra(key));
  const { errors, extra, t, owners, orgs, org, d } = v;
  const [rows, cc, scripts] = await Promise.all([listCampaigns(ctx), getTranslations('agent.ccNext'), listScripts(ctx)]);
  return (
    <div className="grid min-w-0 items-start gap-4 desktop:grid-cols-2">
      <Card className="grid gap-3 p-4">
        <h2 className="font-semibold">{t('campaigns')}</h2>
        <Form kind="preview" label={extra('preview')} errors={errors}>
          <Label className="grid gap-1">
            {extra('name')}
            <Input name="name" required maxLength={120} />
          </Label>
          <Goal v={v} value="check" />
          <Due v={v} />
          <Choice
            name="scriptId"
            label={cc('script')}
            empty={cc('auto')}
            choices={scripts
              .filter((s) => s.status === 'published' && s.scope.channel !== 'chat' && s.scope.direction !== 'in')
              .map((s) => [s.scriptId, t(s.goal) + ' · ' + t('version') + ' ' + s.revision])}
          />
          <Choice
            name="distribution"
            label={cc('distribution')}
            choices={['capacity', 'equal', 'manual'].map((k) => [k, cc(k)])}
          />
          <Label className="grid gap-1">
            {cc('zone')}
            <Input name="zone" defaultValue="Asia/Tashkent" required maxLength={80} />
          </Label>
          <div className="grid grid-cols-2 gap-2">
            <Label className="grid gap-1">
              {cc('from')}
              <Input type="time" name="from" defaultValue="09:00" required />
            </Label>
            <Label className="grid gap-1">
              {cc('until')}
              <Input type="time" name="until" defaultValue="18:00" required />
            </Label>
          </div>
          <fieldset className="flex flex-wrap gap-2">
            <legend>{cc('days')}</legend>
            {[1, 2, 3, 4, 5, 6, 0].map((day) => (
              <Check
                key={day}
                name="days"
                label={d.weekday(new Date(Date.UTC(2026, 11, 20 + day)), 'UTC')}
                value={String(day)}
                checked={day > 0 && day < 6}
              />
            ))}
          </fieldset>
          <Choice label={extra('mode')} name="mode" choices={['manual', 'silent'].map((k) => [k, extra(k)])} />
          <fieldset>
            <legend>{t('org')}</legend>
            {orgs.map(([id, name]) => (
              <Check key={id} name="ids" label={name} value={id} />
            ))}
          </fieldset>
          <Text name="import" label={cc('codes')} optional />
          <Label className="grid min-w-0 gap-1">
            {w('file')}
            <Input type="file" accept=".csv,text/csv" name="csv" />
          </Label>
          <p className="break-words">{w('format')}</p>
          <Check name="daily" value="1" label={w('daily')} />
          <fieldset>
            <legend>{extra('team')}</legend>
            {owners.map(([id, name]) => (
              <Check key={id} name="team" label={name} value={id} />
            ))}
          </fieldset>
          <Label className="grid gap-1">
            {extra('limit')}
            <Input type="number" name="limit" required min={1} max={100} defaultValue={10} />
          </Label>
        </Form>
      </Card>
      <div className="grid min-w-0 gap-3">
        {!rows.length && <p>{t('empty')}</p>}
        {rows.map((row) => {
          const actions =
            row.status === 'active'
              ? ['pause', 'complete', 'cancel']
              : row.status === 'paused'
                ? ['resume', 'cancel']
                : row.status === 'draft'
                  ? row.rules.ids.length || row.rules.daily
                    ? ['launch', 'cancel']
                    : ['cancel']
                  : [];
          return (
            <Card key={row.campaignId} className="grid gap-3 p-4">
              <strong className="break-words">
                {row.name} · {extra(row.status)}
              </strong>
              <p>
                {t(row.goal)} · {d.dateTime(row.dueOn)} · {extra('ready')} {row.rules.ids.length}
              </p>
              <details open={focus === row.campaignId}>
                <summary className="cursor-pointer">{extra('preview')}</summary>
                {row.rules.window && (
                  <p>
                    {row.rules.window.zone} · {row.rules.window.from} / {row.rules.window.until} ·{' '}
                    {row.rules.window.days.map((day) => d.weekday(new Date(Date.UTC(2026, 11, 20 + day)), 'UTC')).join(', ')}
                  </p>
                )}
                <p>
                  {cc(row.rules.distribution)} · {row.rules.team.map(v.owner).join(', ')}
                </p>
                <p>
                  {Array.from(new Set(row.rules.rows.map((r) => r.reason)))
                    .map((key) => reason(key) + ' ' + row.rules.rows.filter((r) => r.reason === key).length)
                    .join(' · ')}
                </p>
                <ol>
                  {row.rules.rows.map((r) => (
                    <li key={r.line}>
                      {r.line} · {r.orgId && org(r.orgId)} {reason(r.reason)} {r.due && d.dateTime(new Date(r.due))}
                    </li>
                  ))}
                </ol>
              </details>
              <TextLink href={root + '?campaignId=' + row.campaignId}>{t('tasks')}</TextLink>
              <div className="flex flex-wrap gap-2">
                {actions.map((kind) => (
                  <Form key={kind} kind={'campaign.' + kind} label={extra(kind)} errors={errors}>
                    <Fields id={row.campaignId} version={row.version} />
                  </Form>
                ))}
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
