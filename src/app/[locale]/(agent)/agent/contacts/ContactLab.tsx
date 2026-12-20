import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import type { StaffContext } from '@/modules/hdc/api';
import { labOverview } from '@/modules/hdt/api/contact-lab';
import { QA_CRITERIA } from '@/modules/hdt/api/contact-quality';
import { Card } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { TextLink } from '@/ui/components/TextLink';
import { Form, RefreshJobs } from './Form';
import { Check, Choice, Fields, root, type View, type Item } from './view';

export async function ContactLab({ ctx, item, v }: { ctx: StaffContext; item: Item; v: View }) {
  if (ctx.actor.staffRole !== 'admin' || item.answers.participants.includes(ctx.actor.userId)) return null;
  const lab = await labOverview(ctx, { contactId: item.contactId });
  if (!lab || (item.channel === 'phone' && !lab.phone)) return null;
  const t = await getTranslations('agent.ccLab');
  const available = lab.groups.filter((group) => group.channel === item.channel && !group.paused);
  const row = lab.items[0];
  const analysis = row?.analysis;
  const previous = row?.signed;
  const fields = <Fields id={item.contactId} orgId={item.orgId} />;
  return (
    <Card className="grid min-w-0 gap-3 p-4" data-contact-lab="">
      <h2 className="font-semibold">{t('title')}</h2>
      <p>{t('notice')}</p>
      {!row && (lab.used >= 30 || !available.length) ? (
        <p role="status">{available.length ? t('budget', { used: lab.used }) : t('paused')}</p>
      ) : !row ? (
        <Form kind="lab.queue" label={t('queue')} errors={v.errors}>
          {fields}
          <input type="hidden" name="channel" value={item.channel} />
          <Choice name="language" label={t('language')} choices={available.map(({ language }) => [language, language.toUpperCase()])} />
          <Label>{t('example')}<Input name="example" type="number" min={1} max={50} defaultValue={1} required /></Label>
          <p>{t('budget', { used: lab.used })}</p>
        </Form>
      ) : (
        <>
          <p role="status">{t(row.status)} · {row.language.toUpperCase()} · {t('expires', { date: v.d.dateTime(row.expires) })}</p>
          <RefreshJobs label={v.errors.refresh!} />
          {analysis && <>
            <a href={'#lab-' + analysis.issue.source} className="underline">{analysis.issue.text}</a>
            {[...analysis.actions, ...analysis.promises, ...analysis.concerns].map((note, i) =>
              <a key={i} href={'#lab-' + note.source} className="underline">{note.text}</a>)}
            <ol className="grid gap-2">
              {row.lines.map(line =>
                <li key={line.id} id={'lab-' + line.id} className="break-words">
                  <strong>{t(line.speaker)}</strong> {line.from !== undefined && <span>{line.from}-{line.to} · </span>}{line.text}
                </li>)}
            </ol>
            {previous ? (
              <div className="grid gap-1">
                <strong>{t('score')} · {row.score}% · {v.owner(previous.reviewer)}</strong>
                {previous.critical && <p>{t('risk')}</p>}
                {QA_CRITERIA.map((key, i) => <p key={key}>{v.extra(key)} · {previous.proposed[i]} → {previous.values[i]} · {t(previous.reasons[i]!)}</p>)}
              </div>
            ) : (
              <Form kind="lab.sign" label={t('sign')} errors={v.errors}>
                {fields}
                <input type="hidden" name="jobId" value={row.id} />
                {QA_CRITERIA.map(key => {
                  const f = analysis.findings.find(a => a.criterion === key)!;
                  return <fieldset className="grid min-w-0 gap-2" key={key}>
                    <legend className="font-semibold">{v.extra(key)} · {f.value}/2</legend>
                    <a className="underline" href={'#lab-' + f.evidence}>{f.advice} · {t('confidence', { value: Math.round(f.confidence * 100) })}</a>
                    <div className="grid gap-2 tablet:grid-cols-2">
                      <Choice name={'value.' + key} label={t('score')} choices={['0', '1', '2'].map(k => [k, k])} value={String(f.value)} />
                      <Choice name={'reason.' + key} label={t('reason')} choices={['agree', 'content', 'speaker', 'context', 'risk'].map(k => [k, t(k)])} />
                    </div>
                  </fieldset>;
                })}
                <Check name="critical" value="1" label={t('risk')} checked={!!analysis.criticalSource} />
                <Check name="confirmed" value="1" label={t('confirm')} />
              </Form>
            )}
          </>}
          <Form kind="lab.cancel" label={t('cancel')} errors={v.errors}>
            {fields}
            <input type="hidden" name="jobId" value={row.id} />
          </Form>
        </>
      )}
    </Card>
  );
}

export async function LabSummary({ ctx, orgId }: { ctx: StaffContext; orgId?: string }) {
  const lab = await labOverview(ctx, { orgId });
  if (!lab || (orgId && !lab.items.length)) return null;
  const t = await getTranslations('agent.ccLab');
  const extra = await getTranslations('agent.ccExtra');
  const d = await getDates();
  return <Card className="grid min-w-0 gap-3 p-4" data-lab-summary="">
    <h2 className="font-semibold">{t('title')}</h2>
    <p>{t('notice')}</p>
    {!orgId && <>
      <p>{t('budget', { used: lab.used })}</p>
      <div className="grid gap-3 tablet:grid-cols-2">
        {lab.groups.map(g => <div className="grid gap-1" key={g.language + g.channel}>
          <strong>{g.language.toUpperCase()} · {t(g.channel)} · {g.model}</strong>
          {g.paused && <p role="alert">{t('paused')}</p>}
          <p>{t('stats', { total: g.total, queued: g.queued, failed: g.failed, missing: g.missing })}</p>
          <p>{t('quality', { count: g.count, agreement: g.agreement === null ? '…' : Math.round(g.agreement * 100) + '%', error: g.error?.toFixed(1) ?? '…' })}</p>
          <p>{t('risks', { missed: g.missed, falseAlarms: g.falseAlarms })}</p>
          {g.count > 0 && <ul>{QA_CRITERIA.map((key, i) => <li key={key}>{extra(key)} · {g.matched[i]}/{g.count}</li>)}</ul>}
        </div>)}
      </div>
    </>}
    {lab.items.map(row => <div className="flex flex-wrap gap-2" key={row.id}>
      <TextLink href={root + '?id=' + row.contactId}>{t('open')}</TextLink>
      <span>{t(row.channel)} · {row.language.toUpperCase()} · {t(row.status)} {row.score !== null && row.score + '%'}</span>
      <span>{t('expires', { date: d.dateTime(row.expires) })}</span>
    </div>)}
  </Card>;
}
