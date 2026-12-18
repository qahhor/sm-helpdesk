import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { Link } from '@/i18n/navigation';
import { firstParam } from '@/lib/search-params';
import type { StaffContext } from '@/modules/hdc/api';
import {
  ARTICLE_TYPES, ATTENTION_REASONS, contentAccess, documentReview, importReview, isHdkError, releaseReview,
} from '@/modules/hdk/api/content-review';
import { requiredCases } from '@/modules/hdk/api/review-policy';
import { listActiveModules } from '@/modules/hdr/api';
import { regulationMatrix } from '@/modules/hdk/api/regulations';
import { canSeeBreakdown } from '@/modules/hdt/api';
import { supportCases } from '@/modules/hdt/api/service-review';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { MetricsSkeleton } from '../MetricsSkeleton';
import { periodCarry } from '../sections';
import { loadMetricsView, type MetricsQuery, metricsText } from './load';
import { MetricsShell, PeriodBlock } from './MetricsShell';
import { ReviewWorkspace } from './ReviewWorkspace';
import { ApiComparison } from './ApiComparison';
import { SupportingMaterials } from './SupportingMaterials';

type Report = 'documents' | 'api' | 'releases';
type Props = { report: Report; query: MetricsQuery; staff: StaffContext };
const card = 'flex min-w-0 flex-col gap-3 rounded-card border border-border bg-card p-4';
const link = 'inline-flex min-h-control items-center font-medium text-link underline-offset-2 hover:underline';
const caption = 'text-sm text-secondary-foreground';
const languages = ['ru', 'uz', 'en'] as const;

export async function ContentReport({ report, query }: Omit<Props, 'staff'>) {
  const staff = await requireStaffActor();
  if (!(await contentAccess(staff))[report]) notFound();
  return (
    <MetricsShell staff={staff} current={report} query={query}>
      <Suspense fallback={<MetricsSkeleton />}>
        <ReportBody report={report} query={query} staff={staff} />
      </Suspense>
    </MetricsShell>
  );
}

async function ReportBody({ staff, report, query }: Props) {
  const { t, format, d, share, none } = await metricsText();
  const path = `/agent/metrics/${report}`;
  const params = new URLSearchParams(periodCarry(query));
  const status=firstParam(query.status) || 'all';
  if(report==='releases'&&status!=='all')params.set('status',status);
  const url = (changes: Record<string, string | undefined>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    return `${path}?${next}`;
  };
  const paging = ({ page, more }: { page: number; more: boolean }) => (page > 1 || more) && (
    <div className="flex flex-wrap items-center justify-center gap-4">
      {page > 1 && <Link className={link} href={url({ page: String(page - 1) })}>{t('metrics.review.back')}</Link>}
      <span className="tabular-nums">{format.number(page)}</span>
      {more && <Link className={link} href={url({ page: String(page + 1) })}>{t('metrics.review.next')}</Link>}
    </div>
  );
  const empty = <div className={card}><p>{t('kb.list.empty.filteredTitle')}</p>
    <Link className={link} href={path}>{t('kb.list.filters.reset')}</Link></div>;
  const page = firstParam(query.page);
  if (report==='api' && firstParam(query.tab)==='compare') return <ApiComparison staff={staff} query={query}/>;
  if (report==='documents' && firstParam(query.tab)==='inventory') return <section data-content-report={report}>
    <SupportingMaterials staff={staff} query={query} />
  </section>;
  if (firstParam(query.tab) === 'review') return <ReviewWorkspace staff={staff} report={report} query={query} />;
  if (report === 'documents' && canSeeBreakdown(staff) && firstParam(query.tab) === 'rules') {
    return <section data-content-report={report} className="flex min-w-0 flex-col gap-4">
      <Link className={link} href={url({})}>{t('metrics.review.registry')}</Link>
      <Rules staff={staff} query={query} />
    </section>;
  }
  const read = async () => {
    if (report === 'api') return { key: report, data: await importReview(staff, { page }) } as const;
    if (report === 'releases') return { key: report, data: await releaseReview(staff, { page,status }) } as const;
    const type = firstParam(query.type) || undefined;
    const filter = firstParam(query.filter) || undefined;
    const spaceCode = firstParam(query.spaceCode) || undefined;
    const mine = firstParam(query.mine) === 'on';
    const data = await documentReview(staff, { page, type, filter, spaceCode, mine });
    if (type) params.set('type', type);
    if (filter) params.set('filter', filter);
    if (mine) params.set('mine', 'on');
    if (spaceCode) params.set('spaceCode', spaceCode);
    return { key: report, data } as const;
  };
  const result = await read().catch((error) => {
    if (!isHdkError(error) || error.code !== 'invalid_input') throw error;
    return null;
  });
  if (!result) return <><Alert tone="danger">{t('metrics.errors.invalid_input')}</Alert>{empty}</>;
  return (
    <section data-content-report={report} className="flex min-w-0 flex-col gap-4">
      {result.key === 'documents' && <>
        <div className="flex flex-wrap gap-x-4">
          <Link data-p1-review className={link} href={url({tab:'review'})}>{t('metrics.p1.accuracy')}</Link>
          <Link data-p1-inventory className={link} href={url({tab:'inventory'})}>{t('metrics.p1.inventory')}</Link>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className={caption}>{t('metrics.review.snapshot')}</p>
          {canSeeBreakdown(staff) && <Link prefetch={false} href={url({ tab: 'rules', line: 'support' })} className={link}>{t('metrics.review.rules')}</Link>}
        </div>
        <div className="grid grid-cols-2 gap-2 laptop:grid-cols-4">
          {([
            [undefined, t('metrics.review.total'), result.data.total],
            ['attention', t('kb.attention.title'), result.data.flagged],
            ['unpublished', t('metrics.review.unpublished'), result.data.unpublished],
            ['unowned', t('metrics.review.unowned'), result.data.unowned],
          ] as const).map(([key, label, value]) => <Link key={label} className={card + ' hover:border-primary' + (key===result.data.filter?' border-primary bg-selected':'')}
            aria-current={key === result.data.filter || undefined} href={url({ filter: key })} prefetch={false}>
            <span className="text-sm">{label}</span><strong className="mt-auto text-figure tabular-nums">{format.number(value)}</strong>
          </Link>)}
        </div>
        <form method="get" className="flex flex-wrap items-end gap-3 text-sm">
          {Array.from(new URLSearchParams(periodCarry(query))).map(([key, value]) => <input key={key} type="hidden" name={key} value={value} />)}
          {params.has('spaceCode') && <input type="hidden" name="spaceCode" value={params.get('spaceCode')!} />}
          <label className="flex min-w-0 flex-col gap-1">{t('kb.list.filters.type')}
            <Select name="type" defaultValue={result.data.type ?? ''}>
              <option value="">{t('kb.list.filters.any')}</option>
              {ARTICLE_TYPES.map((k) => <option key={k} value={k}>{t(`kb.types.${k}`)}</option>)}
            </Select>
          </label>
          <label className="flex min-w-0 flex-col gap-1">{t('metrics.review.issue')}
            <Select name="filter" defaultValue={result.data.filter ?? ''}>
              <option value="">{t('kb.list.filters.any')}</option>
              <option value="attention">{t('kb.attention.title')}</option>
              {['unpublished', 'unowned', 'expired'].map((k) => <option key={k} value={k}>{t(`metrics.review.${k}`)}</option>)}
              {ATTENTION_REASONS.map((k) => <option key={k} value={k}>{t(`kb.attention.reasons.${k}`)}</option>)}
            </Select>
          </label>
          <label className="inline-flex min-h-control items-center gap-2">
            <input name="mine" type="checkbox" defaultChecked={params.has('mine')} className="size-5 accent-primary" />{t('kb.list.filters.mine')}
          </label>
          <SubmitButton>{t('kb.list.filters.apply')}</SubmitButton>
          <Link href={path} className={link}>{t('kb.list.filters.reset')}</Link>
        </form>
        <p className={caption}>{t('metrics.review.total')} · {format.number(result.data.matched)}</p>
        {result.data.items.map((r) => <article key={r.number} className={card}>
          <div className="flex flex-wrap justify-between gap-2 text-sm text-secondary-foreground">
            <span>{t(`kb.types.${r.type}`)} · <Link className="text-link underline" href={url({ spaceCode: r.space })}>{r.space}</Link> · {t(`metrics.review.${r.audience}`)}</span>
            <span>{t('kb.list.owner', { name: r.owner ?? none })}</span>
          </div>
          <h2 className="font-semibold wrap-anywhere">
            <Link className="text-link hover:underline" href={`/agent/solutions/${r.number}?locale=${r.locale}`}>
              {t('kb.number', { number: r.number })} · {r.title || t('kb.list.languages.draft')}
            </Link>
          </h2>
          <div className="flex flex-wrap gap-2 text-sm">
            {r.reasons.map((key) => <span className="rounded-control bg-selected px-2 py-1 text-selected-foreground" key={key}>{t(`kb.attention.reasons.${key}`)}</span>)}
            {!r.reasons.length && <span className={caption}>{t('metrics.review.noIssue')}</span>}
          </div>
          <div className="grid grid-cols-1 gap-2 border-t border-border pt-3 text-sm tablet:grid-cols-3">
            {languages.map((lang) => {
              const published = r.languages[lang];
              return <Link key={lang} href={`/agent/solutions/${r.number}?locale=${lang}`} className="hover:underline">
                <strong>{lang.toUpperCase()}</strong> · {published ? t(published.stale ? 'kb.list.languages.outdated' : 'kb.list.languages.published') : t('metrics.review.unpublished')}
                {published?.version && ' · ' + t('kb.number', { number: published.version })}
              </Link>;
            })}
          </div>
          <details className={caption}>
            <summary className="cursor-pointer font-medium text-link">{t('kb.metrics.title')} · {t('kb.metrics.periods.30')}</summary>
            <p className="mt-2">{t('metrics.review.verified')} · {r.verified ?? none}</p>
            {r.stats && <div className="my-2 grid gap-2 tablet:grid-cols-2">
              <span>{t('kb.metrics.views')} · {format.number(r.stats.views)}</span>
              <span>{t('kb.metrics.ratingsValue', { up: r.stats.ratingsUp, down: r.stats.ratingsDown })}</span>
              <span>{t('kb.metrics.helpedInSuggest')} · {t('metrics.overview.slaOf', { ok: r.stats.helpedInSuggest, total: r.stats.shown })}</span>
              <span>{t('kb.metrics.ticketsAfterReading')} · {format.number(r.stats.ticketsAfterReading)}</span>
            </div>}
            <p>{t('metrics.review.manual')}</p>
          </details>
        </article>)}
      </>}
      {result.key === 'api' && <>
        <div className="flex flex-wrap gap-x-5">
          <Link data-p1-review className={link} href={url({tab:'review'})}>{t('metrics.p1.catalog')}</Link>
          <Link data-compare className={link} href={url({tab:'compare'})}>{t('metrics.p1.versionsDiff.compare')}</Link>
        </div>
        <p className={caption}>{t('metrics.review.apiNote')}</p>
        <Link href="/agent/kb/imports" className={link}>{t('kb.imports.title')}</Link>
        {result.data.items.map((r) => <article key={r.id} className={card}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2><Link href={`/agent/kb/imports?run=${r.id}`} className={link}>
              {r.code} · {r.locale.toUpperCase()} · {d.dateTime(new Date(r.created))}
            </Link></h2>
            <span className={caption}>{t(`kb.imports.status.${r.status}`)}</span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong>{t('metrics.review.published')} · {share(r.linked ? r.published / r.linked * 100 : null)}</strong>
            <span>{t('metrics.overview.slaOf', { ok: r.published, total: r.linked })}</span>
          </div>
          {r.linked > 0 && <progress className="h-2 w-full accent-primary" aria-label={t('metrics.review.published')} max={r.linked} value={r.published} />}
          <div className="flex flex-wrap gap-3 text-sm">
            <span>{t('kb.imports.status.skipped')} · {r.skipped}</span>
            <span>{t('metrics.review.errors')} · {r.failed}</span>
            <span>{t('metrics.review.lost')} · {r.detached}</span>
          </div>
          {r.warnings.map((key) => <p key={key} className={caption}>{t.has(`kb.imports.warnings.${key}`) ? t(`kb.imports.warnings.${key}`) : t('metrics.review.issue')}</p>)}
        </article>)}
      </>}
      {result.key === 'releases' && <>
        <nav aria-label={t('metrics.p1.releaseQuality.dashboard')} className="flex flex-wrap gap-1">
          {['all','draft','published'].map(state=><Link key={state} className={link+' rounded-control px-3 '+(status===state?'bg-selected text-selected-foreground':'')}
            href={url({status:state})} data-release-state={state} aria-current={status===state?'page':undefined}>
            {t('metrics.p1.releaseQuality.'+state)}
          </Link>)}
        </nav>
        <p className={caption}>{t('metrics.review.releaseNote')}</p>
        {result.data.items.map((r) => <article className={card} key={r.id}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2><Link href={`/agent/releases?edit=${r.id}`} className={link + ' wrap-anywhere'}>{r.version} · {r.date}</Link></h2>
            <Link data-p1-review className={link} href={url({tab:'review',release:r.id,page})}>{t('metrics.p1.releaseQuality.open')}</Link>
            <span className={caption}>{t(`metrics.review.${r.audience}`)} · {t(`metrics.review.${r.status}`)}</span>
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm tabular-nums">
            {r.classified===null?<span className={caption}>{t('metrics.p1.notTracked')}</span>:
              <span>{t('metrics.p1.classified')} <strong>{r.classified} / {r.total}</strong></span>}
            {r.required!==null&&r.required>0&&<span>{t('metrics.p1.releaseQuality.docs')} <strong>{r.verified} / {r.required}</strong></span>}
            {r.overdue>0&&<Link className="font-medium text-destructive underline"
              href={url({tab:'review',release:r.id,tasks:'overdue',page})+'#release-checks'}>
              {t('metrics.p1.releaseQuality.overdue')} · {r.overdue}
            </Link>}
          </div>
          <div className="grid gap-3 tablet:grid-cols-3">
            {languages.map((lang) => {
              const item = r.languages[lang];
              return <div key={lang} className="flex flex-col gap-1 rounded-control border border-border p-3 text-sm">
                <strong>{lang.toUpperCase()} · {t('metrics.overview.slaOf', { ok: r.total - item.missing, total: r.total })}</strong>
                <span>{item.ready ? t('metrics.review.ready') : !item.title ? t('metrics.review.noTitle') : r.total ? t('metrics.review.missingItems') + ' · ' + item.missing : none}</span>
                <span className={caption}>{t('metrics.review.linked')} · {r.linked[lang] ?? 0}</span>
              </div>;
            })}
          </div>
          <p className={caption}>{t('metrics.review.unlinked')} · {r.unlinked} · {t('metrics.review.pending')} · {r.pending}</p>
        </article>)}
      </>}
      {!result.data.items.length && empty}
      {paging(result.data)}
    </section>
  );
}

async function Rules({ staff, query }: Omit<Props, 'report'>) {
  const [{ view, invalid, input }, { t, locale, share, none }] = await Promise.all([
    loadMetricsView(staff, { ...query, line: 'support' }), metricsText(),
  ]);
  const [observed,mandatory,modules]=await Promise.all([
    supportCases(staff, { ...input, locale }), requiredCases(staff), listActiveModules(staff.actor,locale),
  ]);
  const pairs=observed.map(row=>({...row,processes:[] as string[]}));
  for(const process of mandatory) {
    let row=pairs.find(p=>p.moduleId===process.moduleId&&p.type===process.type);
    if(!row){
      row={moduleId:process.moduleId,type:process.type,total:0,processes:[],module:process.moduleId?modules.find(m=>m.moduleId===process.moduleId)?.name:null};
      pairs.push(row);
    }
    if(!row.processes.includes(process.title))row.processes.push(process.title);
  }
  const choices = await regulationMatrix(staff, { pairs, locale });
  const matched=(i:number)=>choices[i]?.kind==='regulation'&&choices[i].locale===locale;
  const covered=pairs.filter((_,i)=>matched(i)).length;
  const required=pairs.filter(p=>p.processes.length).length;
  return <>
    <PeriodBlock view={view} invalid={invalid} query={query} supportOnly />
    <div className={card}>
      <h2 className="font-semibold">{t('metrics.review.rules')} · {share(pairs.length ? covered / pairs.length * 100 : null)}</h2>
      <div className="grid gap-3 text-sm tablet:grid-cols-3">
        <p>{t('metrics.p1.actual')}<strong className="block text-base">{observed.filter((_,i)=>matched(i)).length} / {observed.length}</strong></p>
        <p>{required?t('metrics.p1.processes'):t('metrics.p1.unspecified')}{!!required&&<strong className="block text-base">{pairs.filter((p,i)=>p.processes.length&&matched(i)).length} / {required}</strong>}</p>
        <p>{t('metrics.p1.totalPairs')}<strong className="block text-base">{covered} / {pairs.length}</strong></p>
      </div>
      <p className={caption}>{t('metrics.review.rulesNote')}</p>
      {pairs.map((pair, i) => {
        const row = choices[i];
        return <div key={pair.moduleId + '/' + pair.type} className="grid gap-2 border-t border-border pt-3 text-sm tablet:grid-cols-2">
          <div>
            <strong>{pair.module ?? t(pair.moduleId ? 'metrics.breakdown.unknown' : 'metrics.breakdown.noModule')} · {t(`ticket.types.${pair.type}`)}</strong>
            <p>{t('metrics.overview.basedOn', { count: pair.total })}</p>
            {pair.processes.map(title=><p key={title} className="wrap-anywhere font-medium">{title}</p>)}
          </div>
          <div>
            {row?.kind === 'regulation' ? <>
              <strong className="wrap-anywhere">{row.title} · {row.locale.toUpperCase()}</strong>
              <p>{t('metrics.review.verified')} · {row.verified ?? none}</p>
              {row.flagged && <span>{t('kb.list.verification')}</span>}
            </> : t(row ? 'metrics.review.playbook' : 'metrics.review.missing')}
            {row && <p className={caption}>{row.general && t('metrics.review.general') + ' · '}{t('metrics.review.steps')} · {row.steps}</p>}
          </div>
        </div>;
      })}
    </div>
  </>;
}
