import { firstParam } from '@/lib/search-params';
import { gapRights } from '@/modules/hdk/api/gaps';
import { canSeeBreakdown } from '@/modules/hdt/api';
import { KnowledgeDashboard, KnowledgeTabs } from '../_view/KnowledgeDashboard';
import { searchReview } from '@/modules/hdk/api/content-review';
import { Evaluation } from '../_view/Evaluation';
import { localizedTitle } from '@/i18n/page-metadata';
import { Suspense } from 'react';
import { Link } from '@/i18n/navigation';
import { type CandidateMetrics, candidateMetrics, canSeeCandidateMetrics } from '@/modules/hda/api/candidate-metrics';
import { getKnowledgeMetrics } from '@/modules/hdk/api/metrics';
import { canSeeSuggestMisses, type MissSummary, suggestMisses } from '@/modules/hdk/api/misses';
import { type ProblemMetrics, problemMetrics } from '@/modules/hdp/api/metrics';
import { type OutageMetrics, outageMetrics } from '@/modules/hdp/api/outages';
import { listActiveModules } from '@/modules/hdr/api';
import type { StaffContext } from '@/modules/hdc/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { buttonVariants } from '@/ui/components/button';
import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { RowsLimit } from '@/ui/components/RowsLimit';
import { loadMetricsView, type MetricsQuery, metricsText } from '../_view/load';
import { MetricsShell, PeriodBlock } from '../_view/MetricsShell';
import { cell, Explain, head, numeric, Stat } from '../_view/parts';
import { MetricsSkeleton } from '../MetricsSkeleton';
import { Table, THead, Th, Tr } from '@/ui/components/DataTable';

export const generateMetadata = localizedTitle('agent.metrics.nav.knowledge');

// "Показатели", подраздел "База знаний" (FR-MET-02, 05, 08, 09, FR-CAND-08; план M5, задача 11; план M5c, задача 11;
// план W6, решение 17; решение 0305): подсказка решений и самообслуживание, частые ошибки без решения, что клиенты
// ищут и не находят, известные проблемы и кандидаты в решения. Считает модуль hdk за тот же период.

export default async function MetricsKnowledgePage({ searchParams }: PageProps<'/[locale]/agent/metrics/knowledge'>) {
  const staff = await requireStaffActor();
  const query = await searchParams;
  return (
    <MetricsShell staff={staff} current="knowledge" query={query}>
      <Suspense fallback={<MetricsSkeleton />}>
        <KnowledgeContent staff={staff} query={query} />
      </Suspense>
    </MetricsShell>
  );
}

async function KnowledgeContent({ staff, query }: { staff: StaffContext; query: MetricsQuery }) {
  const { view, invalid, periodQuery } = await loadMetricsView(staff, query);
  const allowed = (await gapRights(staff)).read;
  const impact = allowed && canSeeBreakdown(staff);
  const tab = firstParam(query.tab);
  if ((tab === 'impact' && impact) || (tab === 'gaps' && allowed)) {
    const params = new URLSearchParams(periodQuery);
    params.delete('line');
    if (view.withoutProblems) params.set('noProblems', 'on');
    return <>
      {impact && <PeriodBlock view={{...view,line:'support'}} invalid={invalid} query={query} supportOnly supportTab={tab} />}
      <KnowledgeDashboard staff={staff} tab={tab} query={query} period={params.toString()} impact={impact} />
    </>;
  }
  const range = { from: view.period.from, to: view.period.to };
  const [knowledge, searches] = await Promise.all([
    getKnowledgeMetrics(staff, range),
    searchReview(staff, range),
  ]);
  // Известные проблемы и кандидаты в решения (план M5c, задача 11; FR-MET-08, 09, FR-CAND-08).
  const problemsBlock: ProblemMetrics = await problemMetrics(staff, range);
  // Сбои сервиса, начавшиеся в периоде (план SQ1, решение 0423).
  const outages: OutageMetrics = await outageMetrics(staff, range);
  const candidatesBlock: CandidateMetrics | null = (await canSeeCandidateMetrics(staff)) ? await candidateMetrics(staff, range) : null;
  // Что клиенты ищут и не находят (план W6, решение 17): администратор и роли публикации решений.
  const misses: MissSummary | null = canSeeSuggestMisses(staff) ? await suggestMisses(staff) : null;
  const { t, format, d, locale, none, number, share } = await metricsText();
  const moduleNames = misses ? new Map((await listActiveModules(staff.actor, locale)).map((m) => [m.moduleId, m.name])) : new Map<string, string>();
  const hours = (value: number | null) => (value === null ? none : t('metrics.hours', { hours: number(value) }));
  const minutes = (value: number | null) => (value === null ? none : t('metrics.outages.minutes', { minutes: value }));

  return (
    <>
      <PeriodBlock view={view} invalid={invalid} query={query} problems={false} />
      {allowed && <KnowledgeTabs tab="overview" impact={impact} period={periodQuery} />}
      {searches && <Evaluation locale={locale} labels={{ none, ...Object.fromEntries(
        ['bench','benchText','benchDate','benchSet','benchSource','benchNone','benchSearch','benchPass','benchFail','benchHit','benchMiss','demo']
          .map(k => [k,t(`metrics.p1.${k}`)])) }} />}
      {searches && <section className="flex flex-col gap-3 rounded-card border border-border bg-card p-4" data-review-search>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-semibold">{t('metrics.review.search')}</h2>
          <div className="flex flex-wrap gap-4 text-sm font-medium text-link">
            <Link href="/agent/kb/gaps" className="hover:underline">{t('kb.gaps.title')}</Link>
            <Link href={`/agent/metrics/ai?${periodQuery}`} className="hover:underline">{t('metrics.nav.ai')}</Link>
          </div>
        </div>
        <p className="text-sm text-secondary-foreground">{t('metrics.review.searchNote')}</p>
        {!searches.length && <p className="text-sm">{none}</p>}
        <p className="text-sm text-secondary-foreground">{t('metrics.p1.cutoff')}</p>
        {searches.map((row) => <div key={row.zone + row.locale} className="grid gap-2 border-t border-border pt-3 text-sm tabular-nums tablet:grid-cols-3">
          <strong>{t(`metrics.review.${row.zone}`)} · {row.locale.toUpperCase()}</strong>
          <div>{t('metrics.review.emptySearch')} · {share(row.empty / row.total * 100)}
            <p className="text-muted-foreground">{t('metrics.review.outOf', { bad: row.empty, total: row.total })}</p>
          </div>
          <div>{t('metrics.review.ignored')} · {row.ignored} / {row.observed} · {share(row.observed ? 100*row.ignored/row.observed : null)}</div>
        </div>)}
      </section>}

      <section aria-labelledby="metrics-deflection" className="flex flex-col gap-3" data-block="deflection">
        <h2 id="metrics-deflection" className="text-base font-semibold">
          {t('metrics.knowledge.title')}
        </h2>
        {knowledge.deflection.shown === 0 ? (
          <p className="text-sm text-secondary-foreground" data-deflection-empty>
            {t('metrics.knowledge.empty')}
          </p>
        ) : (
          <dl className="grid grid-cols-1 gap-3 tablet:grid-cols-2 laptop:grid-cols-3">
            <Stat id="deflection-self" label={t('metrics.knowledge.selfService')} value={share(knowledge.deflection.selfServicePercent)} quiet={knowledge.deflection.selfServicePercent === null}>
              {t('metrics.knowledge.selfServiceHint', { helped: knowledge.deflection.helped, shown: knowledge.deflection.shown })}
            </Stat>
            <Stat id="deflection-shown" label={t('metrics.knowledge.shown')} value={format.number(knowledge.deflection.shown)} />
            <Stat id="deflection-helped" label={t('metrics.knowledge.helped')} value={format.number(knowledge.deflection.helped)} />
            <Stat id="deflection-not-helped" label={t('metrics.knowledge.notHelped')} value={format.number(knowledge.deflection.notHelped)} />
            <Stat id="deflection-tickets" label={t('metrics.knowledge.tickets')} value={format.number(knowledge.deflection.ticketCreated)}>
              {share(knowledge.deflection.ticketPercent)}
            </Stat>
            <Stat id="deflection-left" label={t('metrics.knowledge.left')} value={format.number(knowledge.deflection.left)} />
          </dl>
        )}
        <Explain label={t('metrics.explain')}>{t('metrics.knowledge.hint')}</Explain>
        {knowledge.byOrg && knowledge.byOrg.length > 0 && (
          <Card className="overflow-x-auto" data-breakdown="deflection-org">
            <CardHeader>
              <h3 className="text-base font-semibold">{t('metrics.knowledge.byOrgTitle')}</h3>
            </CardHeader>
            <Table>
              <THead>
                <tr>
                  <Th>{t('metrics.breakdown.org')}</Th>
                  <Th>{t('metrics.knowledge.shown')}</Th>
                  <Th>{t('metrics.knowledge.helped')}</Th>
                  <Th>{t('metrics.knowledge.notHelped')}</Th>
                  <Th>{t('metrics.knowledge.tickets')}</Th>
                  <Th>{t('metrics.knowledge.selfService')}</Th>
                </tr>
              </THead>
              <RowsLimit showAll={t('metrics.showAllRows', { count: knowledge.byOrg.length })}>
                {knowledge.byOrg.map((row) => (
                  <Tr key={row.orgId}>
                    <th scope="row" className={`${cell} text-start font-medium wrap-anywhere`}>
                      <Link href={`/agent/organizations/${row.orgId}`} className="text-link underline-offset-2 hover:underline">
                        {row.name ?? t('metrics.breakdown.unknown')}
                      </Link>
                    </th>
                    <td className={numeric}>{format.number(row.shown)}</td>
                    <td className={numeric}>{format.number(row.helped)}</td>
                    <td className={numeric}>{format.number(row.notHelped)}</td>
                    <td className={numeric}>{format.number(row.ticketCreated)}</td>
                    <td className={numeric}>{share(row.selfServicePercent)}</td>
                  </Tr>
                ))}
              </RowsLimit>
            </Table>
          </Card>
        )}
      </section>

      <Card className="overflow-x-auto" id="metrics-unsolved" data-block="unsolved">
        <CardHeader>
          <h2 className="text-base font-semibold">{t('metrics.knowledge.unsolvedTitle')}</h2>
          <Explain label={t('metrics.explain')}>{t('metrics.knowledge.unsolvedHint')}</Explain>
        </CardHeader>
        {knowledge.unsolved.length === 0 ? (
          <CardContent>
            <p className="text-sm text-secondary-foreground">{t('metrics.knowledge.unsolvedEmpty')}</p>
          </CardContent>
        ) : (
          <Table>
            <THead>
              <tr>
                <Th>{t('metrics.knowledge.code')}</Th>
                <Th>{t('metrics.knowledge.sample')}</Th>
                <Th>{t('metrics.knowledge.orgs')}</Th>
                <Th>{t('metrics.knowledge.times')}</Th>
                {knowledge.canCreate && (
                  <th scope="col" className={head}>
                    {/* Пустой заголовок читается программой чтения экрана (HDA1, находка Д6). */}
                    <span className="sr-only">{t('metrics.knowledge.actionsColumn')}</span>
                  </th>
                )}
              </tr>
            </THead>
            <RowsLimit showAll={t('metrics.showAllRows', { count: knowledge.unsolved.length })}>
              {knowledge.unsolved.map((row) => (
                <Tr key={row.signatureId} data-unsolved={row.signatureId}>
                  <td className={`${cell} font-mono whitespace-nowrap`}>{row.sampleCode ?? t('metrics.knowledge.noCode')}</td>
                  <td className={`${cell} wrap-anywhere`}>{row.sampleMessage ?? t('metrics.knowledge.noSample')}</td>
                  <td className={numeric}>{format.number(row.orgCount)}</td>
                  <td className={numeric}>{format.number(row.occurrences)}</td>
                  {knowledge.canCreate && (
                    <td className={cell}>
                      <Link href={`/agent/solutions/new?signature=${row.signatureId}`} className={buttonVariants({ variant: 'secondary', size: 'small' })}>
                        {t('metrics.knowledge.create')}
                      </Link>
                    </td>
                  )}
                </Tr>
              ))}
            </RowsLimit>
          </Table>
        )}
      </Card>

      {misses && (
        <Card className="overflow-x-auto" id="metrics-misses" data-block="suggest-misses">
          <CardHeader>
            <h2 className="text-base font-semibold">{t('metrics.knowledge.missesTitle')}</h2>
            <Explain label={t('metrics.explain')}>{t('metrics.knowledge.missesHint')}</Explain>
          </CardHeader>
          {misses.recent.length === 0 ? (
            <CardContent>
              <p className="text-sm text-secondary-foreground">{t('metrics.knowledge.missesEmpty')}</p>
            </CardContent>
          ) : (
            <>
              <Table>
                <caption className="sr-only">{t('metrics.knowledge.missesWeek')}</caption>
                <THead>
                  <tr>
                    <Th>{t('metrics.knowledge.missesModule')}</Th>
                    <Th>{t('metrics.knowledge.missesLocale')}</Th>
                    <Th>{t('metrics.knowledge.missesCount')}</Th>
                  </tr>
                </THead>
                <RowsLimit showAll={t('metrics.showAllRows', { count: misses.byModule.length })}>
                  {misses.byModule.map((row) => (
                    <tr key={`${row.moduleId ?? 'none'}-${row.locale}`} className="border-b border-border last:border-b-0">
                      <th scope="row" className={`${cell} text-start font-medium`}>
                        {row.moduleId ? (moduleNames.get(row.moduleId) ?? t('metrics.breakdown.unknown')) : t('metrics.knowledge.missesNoModule')}
                      </th>
                      <td className={cell}>{row.locale}</td>
                      <td className={numeric}>{format.number(row.count)}</td>
                    </tr>
                  ))}
                </RowsLimit>
              </Table>
              <CardContent className="pt-4">
                <h3 className="text-sm font-semibold">{t('metrics.knowledge.missesRecent')}</h3>
                <ul className="mt-2 flex flex-col gap-1 text-sm">
                  {misses.recent.map((row, index) => (
                    <li key={index} className="wrap-anywhere">
                      <span className="text-muted-foreground">{d.date(row.on)} {row.locale}:</span> {row.text}
                    </li>
                  ))}
                </ul>
              </CardContent>
            </>
          )}
        </Card>
      )}

      {/* Известные проблемы и кандидаты (FR-MET-08, 09): активные проблемы на сейчас, остальное по периоду. */}
      <section aria-labelledby="metrics-problems" className="flex flex-col gap-3" data-block="problems">
        <h2 id="metrics-problems" className="text-base font-semibold">
          {t('metrics.problems.title')}
        </h2>
        <dl className="grid gap-3 tablet:grid-cols-3">
          <Stat id="problems-active" label={t('metrics.problems.active')} value={format.number(problemsBlock.activeCount)} />
          <Stat id="problems-fixed" label={t('metrics.problems.fixed')} value={format.number(problemsBlock.fixedCount)} />
          <Stat id="problems-to-fix" label={t('metrics.problems.toFix')} value={hours(problemsBlock.averageHoursToFix)} quiet={problemsBlock.averageHoursToFix === null} />
        </dl>
        {problemsBlock.active.length > 0 && (
          <Card className="overflow-x-auto">
            <Table>
              <THead>
                <tr>
                  <Th>{t('metrics.problems.problem')}</Th>
                  <Th>{t('metrics.problems.tickets')}</Th>
                  <Th>{t('metrics.problems.orgs')}</Th>
                </tr>
              </THead>
              <RowsLimit showAll={t('metrics.showAllRows', { count: problemsBlock.active.length })}>
                {problemsBlock.active.map((row) => (
                  <Tr key={row.number}>
                    <th scope="row" className={`${cell} text-start font-medium wrap-anywhere`}>
                      <Link href={`/agent/problems/${row.number}`} className="text-link underline-offset-2 hover:underline">
                        KP-{row.number} {row.internalTitle}
                      </Link>
                    </th>
                    <td className={`${cell} tabular-nums`}>{row.ticketCount}</td>
                    <td className={`${cell} tabular-nums`}>{row.orgCount}</td>
                  </Tr>
                ))}
              </RowsLimit>
            </Table>
          </Card>
        )}
      </section>

      {/* Сбои сервиса (план SQ1, решение 0423): начавшиеся в периоде, простой и время до обнаружения и восстановления. */}
      <section aria-labelledby="metrics-outages" className="flex flex-col gap-3" data-block="outages">
        <h2 id="metrics-outages" className="text-base font-semibold">
          {t('metrics.outages.title')}
        </h2>
        <dl className="grid gap-3 tablet:grid-cols-3">
          <Stat id="outages-count" label={t('metrics.outages.count')} value={format.number(outages.count)}>
            {outages.count > 0 ? t('metrics.outages.bySeverity', outages.bySeverity) : null}
          </Stat>
          <Stat id="outages-open" label={t('metrics.outages.open')} value={format.number(outages.open)} />
          <Stat id="outages-downtime" label={t('metrics.outages.downtime')} value={minutes(outages.downtimeMinutes)} quiet={outages.count === 0}>
            {outages.count > 0 ? t('metrics.outages.affected', { tickets: outages.ticketCount, orgs: outages.orgCount }) : null}
          </Stat>
          <Stat id="outages-detect" label={t('metrics.outages.toDetect')} value={minutes(outages.averageMinutesToDetect)} quiet={outages.averageMinutesToDetect === null} />
          <Stat id="outages-restore" label={t('metrics.outages.toRestore')} value={minutes(outages.averageMinutesToRestore)} quiet={outages.averageMinutesToRestore === null} />
        </dl>
        {outages.rows.length > 0 && (
          <Card className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border">
                  <th scope="col" className={head}>{t('metrics.outages.problem')}</th>
                  <th scope="col" className={head}>{t('metrics.outages.severity')}</th>
                  <th scope="col" className={head}>{t('metrics.outages.started')}</th>
                  <th scope="col" className={head}>{t('metrics.outages.duration')}</th>
                  <th scope="col" className={head}>{t('metrics.outages.tickets')}</th>
                </tr>
              </thead>
              <tbody>
                {outages.rows.map((row) => (
                  <tr key={row.number} className="border-b border-border last:border-b-0">
                    <th scope="row" className={`${cell} text-start font-medium wrap-anywhere`}>
                      <Link href={`/agent/problems/${row.number}?tab=outage`} className="text-link underline-offset-2 hover:underline">
                        KP-{row.number} {row.internalTitle}
                      </Link>
                    </th>
                    <td className={cell}>{row.severity ? row.severity.toUpperCase() : none}</td>
                    <td className={`${cell} tabular-nums`}>{d.dateTime(row.startedOn)}</td>
                    <td className={`${cell} tabular-nums`}>{row.minutes === null ? t('metrics.outages.going') : minutes(row.minutes)}</td>
                    <td className={`${cell} tabular-nums`}>{row.ticketCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </section>

      {candidatesBlock && (
        <section aria-labelledby="metrics-candidates" className="flex flex-col gap-3" data-block="candidates">
          <h2 id="metrics-candidates" className="text-base font-semibold">
            {t('metrics.candidates.title')}
          </h2>
          <dl className="grid gap-3 tablet:grid-cols-3 laptop:grid-cols-5">
            {(['created', 'accepted', 'merged', 'rejected'] as const).map((key) => (
              <Stat key={key} id={`candidates-${key}`} label={t(`metrics.candidates.${key}`)} value={format.number(candidatesBlock[key])} />
            ))}
            <Stat id="candidates-to-publish" label={t('metrics.candidates.toPublish')} value={hours(candidatesBlock.averageHoursToPublish)} quiet={candidatesBlock.averageHoursToPublish === null} />
          </dl>
        </section>
      )}
    </>
  );
}
