import { ArrowUpRight, MessageSquare, RotateCcw, Search, Star } from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { localizedTitle } from '@/i18n/page-metadata';
import { aiPercent } from '@/lib/ai-format';
import { formatTicketRef, ticketPath } from '@/lib/ticket-ref';
import { AI_FLAG_REASONS, AI_REVIEW_RESULTS } from '@/modules/hda/api/constants';
import { AI_REVIEW_LISTS, REVIEW_ROLES, aiReviewList } from '@/modules/hda/api/review';
import { requireStaffActor } from '@/modules/hdu/api';
import { EmptyState } from '@/ui/components/EmptyState';
import { FilterChips } from '@/ui/components/FilterChips';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { Pagination } from '@/ui/components/Pagination';
import { Select } from '@/ui/components/select';
import { SolutionRef } from '@/ui/components/SolutionRef';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { TicketRef } from '@/ui/components/TicketRef';
import { Table, THead, Th, Tr, Td } from '@/ui/components/DataTable';
import { MetricBar } from '../metrics/_view/MetricBar';
import { reviewHref } from './desk';
import { readReview, type ReviewSearch } from './query';
import { ReviewRowForm } from './ReviewRowForm';
import { ReviewWorkspace } from './ReviewWorkspace';

export const generateMetadata = localizedTitle('agent.aiReview.title');

const titleKey = {flagged:'flagged', low_rated:'lowRated', sample:'sample'} as const;
const cell = 'min-w-0 align-top wrap-anywhere @max-4xl:h-auto @max-4xl:p-0 @4xl:py-4';

export default async function AiReviewPage({searchParams}: {searchParams: Promise<ReviewSearch>}) {
  const staff = await requireStaffActor();
  const selection = readReview(await searchParams);
  const {list,scope,reason,decision,find,before} = selection;
  const [t,r,c,d,locale,page] = await Promise.all([
    getTranslations('agent'), getTranslations('agent.aiReview'), getTranslations('common'), getDates(), getLocale(),
    aiReviewList(staff, {list,scope,reason,decision,q:find,before}),
  ]);
  const canReview = REVIEW_ROLES.includes(staff.actor.staffRole);
  const results = {
    solution_fixed:r('results.solution_fixed'), threshold_raised:r('results.threshold_raised'), no_change:r('results.no_change'),
  };
  const labels = {
    choose:r('choose'), save:r('save'), saved:r('done'), results, pending:r('noResult'),
    reload:r('desk.conflict'), edited:r('desk.edited'),
    errors:{forbidden:r('errors.forbidden'),invalid_input:r('errors.invalid_input'),conflict:r('errors.conflict')},
  };
  const title = r(titleKey[list]);
  const scoped = Boolean(find || reason || decision || scope !== 'open' || before);
  const reset = {href:reviewHref({list,scope:'open',find:''}),label:r('desk.reset')};
  const filterKey = reviewHref(selection,{before});
  const flagged = list === 'flagged';
  return (
    <>
      <PageHeader title={r('title')} breadcrumbs={[{label:t('nav.groups.analytics')},{label:r('title')}]}
        breadcrumbsLabel={t('breadcrumbs')} action={scoped &&
          <Link href={reset.href} prefetch={false} className="inline-flex min-h-control items-center gap-1.5 text-sm text-link hover:underline">
            <RotateCcw aria-hidden className="size-4"/>{reset.label}
          </Link>}/>
      <div className="@container grid min-w-0 gap-4">
        <div className="grid min-w-0 gap-3 rounded-card border border-border bg-card p-3 @4xl:p-4">
          <FilterChips label={r('listLabel')} current={list} items={AI_REVIEW_LISTS.map(key=>({
            key, href:reviewHref(selection,{list:key}), label:r(titleKey[key]),
          }))}/>
          <p className="text-xs text-muted-foreground">{r(`desk.${list}`)}</p>
          <form key={filterKey} method="get" role="search" aria-label={r('desk.filters')}
            className="flex min-w-0 flex-col gap-3 border-t border-border pt-3 @sm:grid @sm:grid-cols-2 @4xl:flex @4xl:flex-row @4xl:items-end">
            {!flagged && <input type="hidden" name="list" value={list}/>}
            {scope !== 'open' && <input type="hidden" name="scope" value={scope}/>}
            <div className="col-span-full flex min-w-0 flex-1 flex-col gap-1">
              <Label htmlFor="review-find">{r('desk.find')}</Label>
              <div className="relative">
                <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden/>
                <Input type="search" name="find" id="review-find" defaultValue={find} placeholder={r('desk.placeholder')}
                  autoComplete="off" maxLength={100} className="w-full ps-9" data-live-search=""/>
              </div>
            </div>
            {flagged && <>
              <div className="flex min-w-0 flex-col gap-1">
                <Label htmlFor="review-reason">{r('columns.reason')}</Label>
                <Select id="review-reason" name="reason" defaultValue={reason ?? ''}>
                  <option value="">{r('desk.any')}</option>
                  {AI_FLAG_REASONS.map(key=><option key={key} value={key}>{t(`ticket.flag.reasons.${key}`)}</option>)}
                </Select>
              </div>
              <div className="flex min-w-0 flex-col gap-1">
                <Label htmlFor="review-type">{r('desk.type')}</Label>
                <Select id="review-type" name="decision" defaultValue={decision ?? ''}>
                  <option value="">{r('desk.any')}</option>
                  <option value="answer">{r('kinds.answer')}</option>
                  <option value="clarify">{r('kinds.clarify')}</option>
                </Select>
              </div>
            </>}
            <SubmitButton className="col-span-full h-field">{r('desk.apply')}</SubmitButton>
          </form>
        </div>
        <ReviewWorkspace key={filterKey + JSON.stringify(page.totals)} selection={selection} initial={page.totals}
          locale={locale} labels={{...results,open:r('scopeOpen'),reviewed:r('desk.reviewed'),all:r('desk.all'),
            progress:r('desk.progress'),outcomes:r('desk.outcomes'),scope:r('scopeLabel'),none:r('desk.none'),
            refresh:r('desk.refresh'),changed:r('desk.changed')}}>
          <section className="min-w-0 rounded-card border border-border bg-card" data-testid={`ai-review-${titleKey[list]}`}>
            <header className="grid gap-1 border-b border-border px-4 py-3">
              <h2 className="text-sm font-semibold">{title}</h2>
              <p className="text-xs text-muted-foreground">{canReview ? r('desk.explain') : r('desk.readonly')}</p>
            </header>
            {page.rows.length === 0 ? (
              <div className="p-4" data-review-empty>
                {find || reason || decision || scope === 'reviewed' || AI_REVIEW_RESULTS.some(key=>key===scope)
                  ? <EmptyState kind="no-results" title={r('desk.empty')} text={r('desk.hint')} reset={reset}/>
                  : <EmptyState size="compact" text={scope === 'open' && !before ? r('emptyOpen') : r('empty')} />}
              </div>
            ) : (
              <Table className="block @4xl:table @4xl:table-fixed" aria-label={title}>
                <THead className="hidden @4xl:table-header-group">
                  <Tr>
                    <Th>{r('columns.ticket')}</Th>
                    <Th>{r('columns.answer')}</Th>
                    <Th>{flagged ? r('columns.reason') : r('columns.after')}</Th>
                    <Th>{r('columns.result')}</Th>
                  </Tr>
                </THead>
                <tbody className="block @4xl:table-row-group">
                  {page.rows.map(row => (
                    <Tr key={row.runId} data-number={row.number} className="grid grid-cols-1 gap-4 p-4 @md:grid-cols-2 @4xl:table-row">
                      <Td className={cell}>
                        <div className="grid min-w-0 gap-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-1">
                            <TicketRef number={row.number}/>
                            <time dateTime={row.createdOn.toISOString()} className="text-xs text-muted-foreground">{d.dateTime(row.createdOn)}</time>
                          </div>
                          <p className="text-sm font-medium">{row.title}</p>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                            {r('desk.rating')}
                            {row.rating === null ? <span>{r('desk.unrated')}</span> :
                              <StatusLabel tone={row.rating<4 ? 'orange':'teal'}>
                                <Star aria-hidden className="me-1 size-3"/>{row.rating} / 5
                              </StatusLabel>}
                          </div>
                        </div>
                      </Td>
                      <Td className={cell} data-review-answer={row.decision ?? undefined}>
                        <div className="grid min-w-0 gap-1.5">
                          <span className="font-medium">{r(`kinds.${row.decision ?? 'unknown'}`)}</span>
                          {row.solutionNumber ? <SolutionRef number={row.solutionNumber} variant="standalone"/>
                            : row.decision !== 'clarify' && row.solutionId && <span className="text-xs text-muted-foreground">{r('solutionNoNumber')}</span>}
                          {row.confidence !== null && <div className="grid gap-1 text-xs text-muted-foreground">
                            <span className="flex flex-wrap justify-between gap-1">
                              {r('desk.confidence')} <span className="font-semibold text-foreground tabular-nums">{aiPercent(row.confidence,locale)}</span>
                            </span>
                            <MetricBar percent={row.confidence*100} tone="primary"/>
                          </div>}
                          {row.messageId && (
                            <Link prefetch={false} href={`${ticketPath(row.number)}#message-${row.messageId}`}
                              className="inline-flex min-h-control-small items-center gap-1 text-sm font-medium text-link hover:underline"
                              aria-label={r('openMessageFor',{ticket:formatTicketRef(row.number)})}>
                              <MessageSquare className="size-4 shrink-0" aria-hidden/>{r('openMessage')}
                              <ArrowUpRight aria-hidden className="size-3.5 shrink-0"/>
                            </Link>
                          )}
                        </div>
                      </Td>
                      <Td className={cell}>
                        <div className="grid min-w-0 justify-items-start gap-2">
                          {flagged && <div className="grid gap-1">
                            <span className="text-xs text-muted-foreground @4xl:hidden">{r('columns.reason')}</span>
                            <span className="font-medium text-label-orange-fg">{row.flagReason ? t(`ticket.flag.reasons.${row.flagReason}`) : r('noReason')}</span>
                            {row.flagComment && <p className="text-sm whitespace-pre-wrap">{row.flagComment}</p>}
                          </div>}
                          <div className="grid gap-1">
                            <span className="text-xs text-muted-foreground">{r('desk.after')}</span>
                            <span className="text-sm">{row.handoffReason ? t(`ticket.aiReasons.${row.handoffReason}`) : r('noHandoff')}</span>
                          </div>
                        </div>
                      </Td>
                      <Td className={cell}>
                        <div className="mb-1 text-xs font-medium text-muted-foreground @4xl:hidden">{r('columns.result')}</div>
                        {canReview ? <ReviewRowForm key={row.reviewResult ?? 'open'} runId={row.runId} current={row.reviewResult}
                          labels={{...labels,aria:r('resultLabel',{ticket:formatTicketRef(row.number)})}}/>
                          : <StatusLabel tone={row.reviewResult ? 'teal':'orange'} className="whitespace-normal">
                            {row.reviewResult ? results[row.reviewResult] : r('noResult')}
                          </StatusLabel>}
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            )}
          </section>
        </ReviewWorkspace>
        <Pagination label={r('pages')}
          labels={{prev:c('pagination.prev'),next:c('pagination.next'),first:c('pagination.first'),page:c.raw('pagination.page') as string}}
          {...(before ? {firstHref:reviewHref(selection)} : {})}
          {...(page.nextBefore ? {nextHref:reviewHref(selection,{before:page.nextBefore})} : {})}/>
      </div>
    </>
  );
}
