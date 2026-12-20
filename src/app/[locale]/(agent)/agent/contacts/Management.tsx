import type { StaffContext } from '@/modules/hdc/api';
import { getTranslations } from 'next-intl/server';
import { listScripts } from '@/modules/hdr/api/contact-scripts';
import { contactJobs } from '@/modules/hdt/api/contact-jobs';
import { listCampaigns } from '@/modules/hdt/api/contact-campaigns';
import { Card } from '@/ui/components/card';
import { Label } from '@/ui/components/label';
import { Input } from '@/ui/components/input';
import { TextLink } from '@/ui/components/TextLink';
import { Form, RefreshJobs, OrganizationChoices } from './Form';
import { TaskSettings, Check, Choice, Due, Fields, Goal, root, Text, type View } from './view';

export async function Campaigns({ ctx, v, focus, offset }: { ctx: StaffContext; offset: number; v: View; focus?: string }) {
  const summary = await getTranslations('agent.ccSummary');
  const summaryWarning = (await getTranslations('agent.ccDetail'))('alert');
  const w = await getTranslations('agent.ccWork');
  const reason = (key: string) => key==='noSource'?plus('noSource'):(['csv', 'person', 'deadline', 'purpose'].includes(key) ? w(key) : extra(key));
  const { errors, extra, t, owners, orgs, org, d } = v;
  const plus = await getTranslations('agent.ccPlus');
  const [rows, cc, scripts, jobs, queue] = await Promise.all([
    listCampaigns(ctx, focus ? 0 : offset, focus),
    getTranslations('agent.ccNext'),
    listScripts(ctx),
    contactJobs(ctx),
    getTranslations('agent.ccQueue'),
  ]);
  return (
    <div className="grid min-w-0 items-start gap-4 desktop:grid-cols-2">
      <Card className="grid gap-3 p-4">
        <h2 className="font-semibold">{t('campaigns')}</h2>
        <Form kind="preview" label={extra('preview')} errors={errors}>
          <Fields />
          <Label className="grid gap-1">
            {extra('name')}
            <Input name="name" required maxLength={120} />
          </Label>
          <Goal v={v} value="check" />
          <Due v={v} />
          <TaskSettings v={v} />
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
          <Choice label={extra('mode')} name="mode" choices={['manual', 'silent','renewal','control'].map((k) => [k, k==='renewal'||k==='control'?plus(k):extra(k)])} />
          <Label>{plus('leadDays')}<Input type="number" name="leadDays" min={1} max={90} defaultValue={7}/></Label>
          <fieldset>
            <legend>{t('org')}</legend>
            <OrganizationChoices orgs={orgs} search={summary('search')} hint={summary('limit')} />
          </fieldset>
          <Text name="import" label={cc('codes')} optional />
          <Label className="grid min-w-0 gap-1">
            {w('file')}
            <Input type="file" accept=".csv,text/csv" name="csv" />
          </Label>
          <p className="break-words">
            {w('format')} {queue('hint')}
          </p>
          <Check name="daily" value="1" label={w('daily')} />
          <fieldset>
            <legend>{extra('team')}</legend>
            {owners.map(([id, name]) => (
              <div key={id} className="grid min-w-0 gap-1 tablet:grid-cols-2">
                <Check name="team" label={name} value={id} />
                <Label>{plus('capacity')}<Input name={'limit.' + id} type="number" min={1} max={100} /></Label>
              </div>
            ))}
          </fieldset>
          <Label className="grid gap-1">
            {extra('limit')}
            <Input type="number" name="limit" required min={1} max={100} defaultValue={10} />
          </Label>
          <Label>{plus('start')}<Input type="datetime-local" name="starts" /></Label>
          <Label>{plus('ends')}<Input type="datetime-local" name="ends" /></Label>
          <Label>{plus('priority')}<Input type="number" name="priority" min={0} max={9} defaultValue={0} /></Label>
          <Label>{plus('hours')}<Input type="number" name="hours" min={24} max={720} defaultValue={24} /></Label>
          <Choice name="success" label={plus('success')} choices={['resolved','verified'].map(k => [k,plus(k)])} />
          <Label>{plus('attempts')}<Input type="number" name="attempts" min={1} max={10} defaultValue={3} />
          </Label>
        </Form>
      </Card>
      <div className="grid min-w-0 gap-3">
        {!!jobs.length && <RefreshJobs label={queue('update')} />}
        {jobs.map((job) => (
          <Card key={job.id} className="grid gap-3 p-4">
            <strong className="break-words">{job.name}</strong>
            <p>
              {queue('upload')} {job.received} / {job.total}
            </p>
            <label>
              {queue('processed')} {job.processed} / {job.total}
              <progress className="block w-full" value={job.processed} max={job.total} />
            </label>
            {job.received < job.total && <p>{queue('partial')}</p>}
            {job.processed === job.total && (
              <Form kind="import.finish" label={queue('finish')} errors={errors}>
                <Fields id={job.id} />
              </Form>
            )}
            <Form kind="import.cancel" label={queue('stop')} errors={errors}>
              <Fields id={job.id} />
            </Form>
          </Card>
        ))}
        {(focus || offset > 0) && <TextLink href={root + '?view=campaigns&page=' + (focus ? 0 : Math.max(0, offset-100))}>{t('previous')}</TextLink>}
        {!focus && rows.length === 100 && <TextLink href={root + '?view=campaigns&page=' + (offset+100)}>{t('next')}</TextLink>}
        {!rows.length && !jobs.length && <p>{t('empty')}</p>}
        {rows.map((row) => {
          const start = focus === row.campaignId && offset < row.rules.rows.length ? offset : 0;
          const link = (page: number) => root + '?view=campaigns&focus=' + row.campaignId + '&page=' + page;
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
                  {row.rules.contactLanguage?.toUpperCase()}{' '}
                  {row.rules.warningMinutes > 0 && (
                    <>
                      {summaryWarning} · {row.rules.warningMinutes}
                    </>
                  )}
                </p>
                <p>
                  {plus('priority')} · {row.rules.priority} · {plus('attempts')} {row.rules.attempts} · {plus('hours')} {row.rules.hours} · {plus(row.rules.success)}
                  {row.rules.starts && ' · ' + d.dateTime(new Date(row.rules.starts))}
                  {row.rules.ends && ' · ' + d.dateTime(new Date(row.rules.ends))}
                </p>
                {row.status==='draft' && <details><summary>{plus('volume')} · {row.rules.window?.zone ?? 'Asia/Tashkent'}</summary>
                  {row.daily.map(item=><p key={item.day+item.owner}>{item.day} · {item.owner?v.owner(item.owner):t('unassigned')} · {item.count}</p>)}
                </details>}
                {row.status === 'draft' && <div><strong>{plus('forecast')}</strong>{row.forecast.map(person =>
                  <p key={person.id}>{v.owner(person.id)} · {person.load} + {person.added} / {person.limit}</p>)}</div>}
                <p>
                  {cc(row.rules.distribution)} · {row.rules.team.map(v.owner).join(', ')}
                </p>
                <p>
                  {Array.from(new Set(row.rules.rows.map((r) => r.reason)))
                    .map((key) => reason(key) + ' ' + row.rules.rows.filter((r) => r.reason === key).length)
                    .join(' · ')}
                </p>
                <ol>
                  {row.rules.rows.slice(start, start + 100).map((r) => (
                    <li key={r.line}>
                      {r.line} · {r.orgId && org(r.orgId)} {reason(r.reason)} {r.due && d.dateTime(new Date(r.due))}
                    </li>
                  ))}
                </ol>
                <div className="flex gap-3">
                  {start > 0 && <TextLink href={link(Math.max(0, start - 100))}>{t('previous')}</TextLink>}
                  {start + 100 < row.rules.rows.length && <TextLink href={link(start + 100)}>{t('next')}</TextLink>}
                </div>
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
