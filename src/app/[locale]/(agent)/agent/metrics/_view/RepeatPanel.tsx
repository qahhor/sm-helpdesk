import { save } from '../review-actions';
import { ArrowRight, Repeat2 } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { firstParam } from '@/lib/search-params';
import type { StaffContext } from '@/modules/hdc/api';
import { isHdtError, METRICS_ROW_CAP } from '@/modules/hdt/api';
import { repeatReport } from '@/modules/hdt/api/repeats';
import { cn } from '@/ui/cn';
import { Alert } from '@/ui/components/alert';
import { TicketRef } from '@/ui/components/TicketRef';
import { Select } from '@/ui/components/select';
import { type MetricsQuery, metricsText } from './load';
import { Explain } from './parts';
import { ReviewForm } from './ReviewForm';

const action = 'inline-flex min-h-control items-center gap-1 text-sm font-medium text-link hover:underline';
const choices = ['pending', 'same', 'different'] as const;
export async function RepeatPanel({ staff, periodQuery, query, zone }: {
  staff: StaffContext; periodQuery: string; query: MetricsQuery; zone: string;
}) {
  const { t, d, locale, share, none } = await metricsText();
  const base = new URLSearchParams(periodQuery);
  const label = (key: string) => t(`metrics.p1.${key}`);
  const open = firstParam(query.repeats) === 'on';
  const report = await repeatReport(staff, { ...Object.fromEntries(base), locale, ...(open && {
    status: firstParam(query.repeatState), source: firstParam(query.solver), module: firstParam(query.topic), page: firstParam(query.rp),
  }) }).catch((error) => {
    if (isHdtError(error) && error.code === 'invalid_input') return null;
    throw error;
  });
  if (!report) return <Alert tone="danger">{t('metrics.errors.invalid_input')}</Alert>;
  const { args, stats: s, recent, previous } = report;
  const href = (extra: Record<string,string> = {}, close = false) => {
    const p = new URLSearchParams(base);
    if (!close) {
      p.set('repeats', 'on');
      p.set('repeatState', args.status);
      p.set('solver', args.source);
      if (args.module) p.set('topic', args.module);
    }
    for (const [k,v] of Object.entries(extra)) {
      if (v) p.set(k, v);
      else p.delete(k);
    }
    return `/agent/metrics?${p}#repeats`;
  };
  const pct = (n: number, total: number) => total ? share(n * 100 / total) : none;
  const moduleName = (id: string) => report.names.get(id) ?? t(id==='none'?'metrics.breakdown.noModule':'metrics.breakdown.unknown');
  const filter = (key: string, value: string, caption: string) => <Link key={value} prefetch={false}
    className={cn('inline-flex min-h-control items-center rounded-control px-3 text-sm hover:underline',
      value === key ? 'bg-selected font-semibold text-selected-foreground' : 'text-link')}
    aria-current={value === key || undefined} href={href(key === args.source ? { solver: value } : { repeatState: value })}>{caption}</Link>;
  return <section id="repeats" data-review-repeats className="scroll-mt-20 flex min-w-0 flex-col gap-3 rounded-card border border-border bg-card p-4">
    <div className="flex flex-wrap items-center justify-between gap-x-4">
      <h2 className="flex items-center gap-2 font-semibold"><Repeat2 aria-hidden className="size-4 text-link" />{label('title')}</h2>
      <Link className={action} prefetch={false} href={href({ period: 'custom', from: recent.fromDay, to: recent.toDay })}>{label('closed')}</Link>
    </div>
    {!s.available ? <Alert tone="info">{report.capped ? t('metrics.capped',{ count: METRICS_ROW_CAP }) : label('expired')}</Alert> :
      <div className="grid grid-cols-2 gap-3 tabular-nums laptop:grid-cols-4">
        <Link className="flex flex-col gap-1 hover:underline" href={href({ repeatState: 'same' })} prefetch={false}>
          <span className="min-h-10 text-sm">{s.awaiting > 0 ? label('lower') : label('repeat')}</span>
          <strong className={s.eligible ? "text-figure text-link" : "text-sm text-muted-foreground"}>{pct(s.repeated,s.eligible)}</strong>
          <span className="text-balance text-xs text-secondary-foreground">{s.eligible>0 && s.repeated+' / '+s.eligible+' · '} {label('new')}&nbsp;{s.tickets}</span>
          {previous && <span className="text-xs">{t('metrics.review.previousCount', { count: `${previous.repeated} / ${previous.eligible}` })}</span>}
        </Link>
        {(['pending','reopened','eligible'] as const).map((key,i) => <Link key={key} href={href({ repeatState: key })} prefetch={false}
          className="flex min-w-0 flex-col gap-1 hover:underline">
          <span className="min-h-10 text-sm">{label(key)}</span>
          <strong className={i>0 && !s.mature ? "text-sm text-muted-foreground" : "text-figure"}>{[s.awaiting, pct(s.reopened,s.mature), pct(s.eligible,s.mature)][i]}</strong>
          <span className="text-xs text-secondary-foreground">{(i===0 || s.mature>0) && [`${label('fresh')} · ${s.fresh}`, `${s.reopened} / ${s.mature}`, `${s.eligible} / ${s.mature}`][i]}</span>
        </Link>)}
      </div>}
    <div className="flex flex-wrap items-center justify-between gap-x-3 text-sm">
      <Explain label={label('window')}>{label('criteria')}</Explain>
      <Link prefetch={false} className={action} href={href({},open)}>{label(open ? 'hide' : 'details')}<ArrowRight aria-hidden className="size-4" /></Link>
    </div>
    {open && s.available && <>
      <div className="flex flex-wrap gap-1 border-t border-border pt-2">
        {['any','human','tez'].map(k => filter(args.source,k,label(k)))}
        {args.module && <Link className={action} href={href({topic:''})}>{moduleName(args.module)} · {t('kb.list.filters.reset')}</Link>}
      </div>
      {report.groups.length > 0 && <details className="text-sm">
        <summary className="cursor-pointer font-medium">{t('metrics.review.module')} · {report.groups.length}</summary>
        <div className="mt-2 max-h-64 overflow-y-auto">
          {report.groups.map(g => <Link key={g.id} className="flex min-h-control flex-wrap items-center justify-between gap-2 border-t border-border hover:bg-selected"
            prefetch={false} href={href({topic:g.id,repeatState:'all'})}><span className="text-link">{moduleName(g.id)}</span>
            <span>{g.repeated} / {g.eligible} · {pct(g.repeated,g.eligible)} · {label('pending')} {g.awaiting}</span></Link>)}
        </div>
      </details>}
      <details key={args.status} className="text-sm">
        <summary className="cursor-pointer py-2 font-medium">{label('repeatFilter')} · {label(args.status)}</summary>
        <div className="flex flex-wrap gap-1">{['all', ...choices, 'fresh', 'unknown', 'reopened','eligible'].map(k => filter(args.status,k,label(k)))}</div>
      </details>
      <p className="text-sm text-secondary-foreground">{report.count ? `${label('rows')} · ${report.count}` : label('empty')}</p>
      {report.items.map(r => <div key={r.ticket + (r.next ?? '')} className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-t border-border pt-3 text-sm">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2 font-medium">
            <TicketRef number={Number(r.number)} />
            {r.following && <><ArrowRight aria-hidden className="size-4" /><TicketRef number={Number(r.following)} /></>}
            {r.reopened && r.mature && label('reopened')}
          </div>
          <span className="text-secondary-foreground">{moduleName(r.module ?? 'none')} · {label(r.tez ? 'tez':'human')} · {d.dateTime(new Date(r.solved),zone)}</span>
          {r.started && <span>{label(r.basis)} · {d.dateTime(new Date(r.started),zone)}</span>}
          {r.verdict === 'same' && !r.credited && <span>{label('credited')}</span>}
        </div>
        {r.next && report.canEdit ? <ReviewForm save={save} labels={{save:label('save'),success:label('saved'),error:label('failure')}}>
          <input type="hidden" name="ticket" value={r.ticket} /><input type="hidden" name="next" value={r.next} />
          <label>{label('decision')}<Select key={r.verdict} name="verdict" defaultValue={r.verdict}>{choices.map(k => <option key={k} value={k}>{label(k)}</option>)}</Select></label>
        </ReviewForm> : <span>{r.next ? label(r.verdict) : !r.mature ? label('fresh') : !r.trusted ? label('unknown') : none}</span>}
      </div>)}
      {report.canEdit&&s.repeated>0&&<Link className={action} href={`/agent/metrics/quality?${base}&sample=repeat#qa-sample`}>{label('toQa')}<ArrowRight className="size-4" aria-hidden/></Link>}
      <div className="flex flex-wrap justify-center gap-4">
        {args.page > 1 && <Link className={action} href={href({rp:String(args.page-1)})}>{t('metrics.review.back')}</Link>}
        {report.more && <Link className={action} href={href({rp:String(args.page+1)})}>{t('metrics.review.next')}</Link>}
      </div>
    </>}
  </section>;
}
