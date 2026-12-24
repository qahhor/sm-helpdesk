import { getTranslations } from 'next-intl/server';
import { ChevronRight, Filter, Headphones, MessageSquare, Phone, Search, ShieldAlert } from 'lucide-react';
import type { StaffContext } from '@/modules/hdc/api';
import { qualityQueue, reviewStatuses, reviewTeams } from '@/modules/hdt/api/contact-quality-queue';
import { goals, outcomes, isHdtError } from '@/modules/hdt/api/contacts';
import { Link } from '@/i18n/navigation';
import { Alert } from '@/ui/components/alert';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { Label } from '@/ui/components/label';
import { Input } from '@/ui/components/input';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { TextLink } from '@/ui/components/TextLink';
import { deskHref } from './desk';
import { reviewParams, reviewTone } from './review';
import { Choice, root, type View } from './view';

export async function QualityQueue({ ctx, v, q }: { ctx: StaffContext; v: View; q: (key: string) => string | undefined }) {
  const { board, d, t, extra, org, owner, orgs, options } = v;
  const [labels, stats, w] = await Promise.all([
    getTranslations('agent.ccQuality'), getTranslations('agent.ccStats'), getTranslations('agent.ccReview.desk'),
  ]);
  const scripts = await getTranslations('agent.ccScripts');
  const date = (days: number) => new Date(+d.now + 5 * 3600000 - days * 86400000).toISOString().slice(0, 10);
  const offset = Number(q('page') ?? 0);
  const params = reviewParams(q);
  if (!params.has('from')) params.set('from', date(29));
  if (!params.has('to')) params.set('to', date(0));
  if (offset) params.set('page', String(offset));
  const href = (change: Record<string,string>) => deskHref(params, change);
  const {size, revision, ...filters} = Object.fromEntries(params);
  delete filters.view;
  delete filters.page;
  const queue = await qualityQueue(ctx, {
    ...filters, offset, size: size ? Number(size) : undefined, revision: revision ? Number(revision) : undefined,
  }).catch(error => {
    if (isHdtError(error)) return null;
    throw error;
  });
  const status = (k:string) => k === 'pending' ? labels(k) : extra(k);
  const categories = ['risk', 'random'] as const;
  const secondary = ['orgId','team','agentId','goal','revision','outcome','size'].filter(key => params.has(key));
  const reset = root + '?view=review';
  return (
    <>
      <Card className="grid min-w-0 gap-3 p-3 tablet:p-4">
        <form key={params.toString()} className="grid min-w-0 gap-3">
          <input type="hidden" name="view" value="review" />
          <div className="grid min-w-0 items-end gap-3 @xs:grid-cols-2 @4xl:grid-cols-4">
            <Label className="grid min-w-0 gap-1 @xs:col-span-2">
              {w('search')}
              <span className="relative">
                <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input name="find" type="search" className="ps-9" maxLength={100} defaultValue={filters.find} placeholder={w('placeholder')} />
              </span>
            </Label>
            <Choice name="channel" label={extra('channel')} choices={options(['chat','phone'])} value={filters.channel} empty={t('all')} />
            <Choice name="reviewStatus" label={t('status')} choices={reviewStatuses.map(k => [k,status(k)])} value={filters.reviewStatus} empty={t('all')} />
            {(['from','to'] as const).map(k => (
              <Label key={k} className="grid min-w-0 gap-1">
                {stats(k)}<Input name={k} type="date" defaultValue={filters[k]} required />
              </Label>
            ))}
            <Choice name="sample" label={labels('sample')} choices={categories.map(k => [k,labels(k)])} value={filters.sample} empty={t('all')} />
            <div className="flex flex-wrap items-center gap-3">
              <SubmitButton className="grow">{t('filter')}</SubmitButton>
              <TextLink href={reset}>{t('reset')}</TextLink>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <span className="text-muted-foreground">{labels('period')}</span>
            {board.team && <Label className="flex min-h-control-small items-center gap-2">
              <input type="checkbox" name="drafts" value="1" className="size-4 accent-primary" defaultChecked={filters.drafts === '1'} />
              {w('mine')}
            </Label>}
          </div>
          <details open={secondary.length > 0} className="min-w-0 border-t border-border pt-2">
            <summary className="w-fit cursor-pointer text-sm font-medium text-link">
              <Filter aria-hidden className="mx-1 inline size-4" />{w('more')}{secondary.length ? ' · ' + secondary.length : ''}
            </summary>
            <div className="grid min-w-0 items-end gap-3 pt-3 @md:grid-cols-2 @4xl:grid-cols-4">
              <Choice name="orgId" label={t('org')} choices={orgs} value={filters.orgId} empty={t('all')} />
              {board.team && <>
                <Choice name="team" label={labels('team')} choices={reviewTeams.map(k => [k, labels(k)])} value={filters.team} empty={t('all')} />
                <Choice name="agentId" label={extra('staff')} choices={board.names.map(m => [m.userId, m.name])} value={filters.agentId} empty={t('all')} />
              </>}
              <Choice name="goal" label={t('library')} choices={options(goals)} value={filters.goal} empty={t('all')} />
              <Label className="grid min-w-0 gap-1">
                {t('version')}<Input name="revision" type="number" min={0} defaultValue={revision} />
              </Label>
              <Choice name="outcome" label={t('outcome')} choices={options(outcomes)} value={filters.outcome} empty={t('all')} />
              {board.manager && <Label className="grid min-w-0 gap-1">
                {labels('size')}<Input name="size" min={1} max={500} type="number" defaultValue={size} />
              </Label>}
            </div>
          </details>
        </form>
      </Card>
      {queue ? <>
        <div className="grid min-w-0 gap-3 @2xl:grid-cols-2">
          {categories.map(key => {
            const {total, reviewed, insufficient} = queue[key];
            const selected = filters.sample === key;
            const Icon = key === 'risk' ? ShieldAlert : Headphones;
            return <Link key={key} aria-current={selected ? 'true' : undefined} href={href({sample: selected ? '' : key})}
              className="grid min-w-0 gap-2 rounded-card border border-border bg-card p-3 text-sm hover:border-ring aria-[current]:border-primary aria-[current]:bg-selected aria-[current]:text-selected-foreground">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="flex items-center gap-2"><Icon aria-hidden className={'size-4 shrink-0 ' + (key === 'risk' ? 'text-label-orange-fg' : 'text-label-teal-fg')} />{labels(key)}</strong>
                {total > 0 && <span className="font-semibold tabular-nums">{Math.round(reviewed * 100 / total)}%</span>}
              </div>
              {total > 0 ? <>
                <progress className="h-1.5 w-full accent-primary" value={reviewed} max={total} aria-label={labels(key) + ' · ' + labels('coverage')} />
                <div className="flex flex-wrap justify-between gap-x-3 text-xs text-muted-foreground">
                  <span>{labels('coverage')} {reviewed}/{total}</span><span>{extra('insufficient')} · {insufficient}</span>
                </div>
              </> : <span className="text-muted-foreground">{w('noGroup')}</span>}
            </Link>;
          })}
        </div>
        {(filters.reviewStatus || filters.drafts || filters.sample) && <p className="text-xs text-muted-foreground">{w('base')}</p>}
        <Card className="min-w-0 divide-y divide-border">
          <h2 className="px-4 py-3 font-semibold" aria-live="polite">{w('results')} · {queue.total}</h2>
          {!queue.rows.length && <EmptyState kind="no-results" text={w('none')} reset={{href:reset,label:t('reset')}} />}
          {queue.rows.map(r => {
            const Icon = r.channel === 'phone' ? Phone : MessageSquare;
            const url = deskHref(new URLSearchParams({id:r.id,agentId:r.agentId,back:params.toString()}));
            return <Link key={r.id + r.agentId} href={url}
              className="grid min-w-0 items-center gap-2 p-3 text-sm hover:bg-card-soft tablet:px-4 @3xl:grid-cols-5">
              <div className="flex min-w-0 items-start gap-3 @3xl:col-span-2">
                <span className={'inline-flex size-9 shrink-0 items-center justify-center rounded-control bg-card-soft ' + (r.channel === 'phone' ? 'text-label-teal-fg' : 'text-link')}>
                  <Icon aria-hidden className="size-5" />
                </span>
                <div className="grid min-w-0 gap-1 break-words">
                  <strong className="text-link">{org(r.orgId)}</strong>
                  <span>{owner(r.agentId)}</span>
                  <span className="text-xs text-muted-foreground">{t(r.channel)} · {r.ended && d.dateTime(r.ended)}{r.number ? ' · SUP-' + r.number : null}</span>
                </div>
              </div>
              <div className="grid min-w-0 gap-1 @max-3xl:ps-12 @3xl:col-span-2">
                <span className="font-medium">{t(r.goal)} · {r.revision ? t('version') + ' ' + r.revision : scripts('fallback')}</span>
                {r.outcome && <span>{t(r.outcome)}</span>}
                <span className={'text-xs ' + (r.reasons.length ? 'text-label-orange-fg' : 'text-muted-foreground')}>
                  {r.reasons.length ? r.reasons.map(k=>labels(k)).join(' · ') : labels('random')}
                </span>
              </div>
              <div className="flex min-w-0 flex-wrap items-center gap-2 @3xl:justify-end">
                <StatusLabel className="max-w-full whitespace-normal" tone={reviewTone(r.status)}>{status(r.status)}</StatusLabel>
                {r.draft && <StatusLabel tone="purple">{extra('draft')}</StatusLabel>}
                {r.critical && <StatusLabel tone="danger" className="whitespace-normal">{extra('critical')}</StatusLabel>}
                {r.score !== null && r.status !== 'disputed' && <strong>{r.score}%</strong>}
                <span className="inline-flex items-center gap-1 font-medium text-link">
                  {w(r.draft ? 'resume' : r.editable ? 'assess' : 'open')}<ChevronRight aria-hidden className="size-4" />
                </span>
              </div>
            </Link>;
          })}
        </Card>
        {(offset > 0 || queue.more) && <div className="flex justify-between gap-2">
          {offset > 0 && <TextLink href={href({page:String(offset-50)})}>{t('previous')}</TextLink>}
          {queue.more && <TextLink href={href({page:String(offset+50)})}>{t('next')}</TextLink>}
        </div>}
      </> : <Alert tone="danger">{w('invalid')}</Alert>}
    </>
  );
}
