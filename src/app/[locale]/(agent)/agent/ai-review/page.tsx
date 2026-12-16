import { localizedTitle } from '@/i18n/page-metadata';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { AI_REVIEW_RESULTS } from '@/modules/hda/api/constants';
import { type AiReviewRow, aiReviewList } from '@/modules/hda/api/review';
import { requireStaffActor } from '@/modules/hdu/api';
import { Card, CardContent } from '@/ui/components/card';
import { PageHeader } from '@/ui/components/PageHeader';
import { formatTicketRef } from '@/lib/ticket-ref';
import { TicketRef } from '@/ui/components/TicketRef';
import { EmptyState } from '@/ui/components/EmptyState';
import { FilterChips } from '@/ui/components/FilterChips';
import { ReviewRowForm } from './ReviewRowForm';

export const generateMetadata = localizedTitle('agent.aiReview.title');

// "Разбор ответов AI" (FR-AI-16, экран "Сводки и разбор ответов AI"; план M5b, задача 8). Три списка: ответы,
// отмеченные сотрудниками как неверные, ответы в обращениях с оценкой ниже 4 и последние ответы за две недели для
// просмотра первых недель пилота (15.6). Итог разбора пишут вторая линия, care и администратор.

const REVIEWERS: readonly string[] = ['agent_l2', 'care', 'admin'];
const head = 'px-3 py-2 text-start text-xs font-medium text-secondary-foreground';
const cell = 'px-3 py-2 align-top';

export default async function AiReviewPage({ searchParams }: { searchParams: Promise<{ scope?: string; before?: string }> }) {
  const staff = await requireStaffActor();
  const t = await getTranslations('agent');
  const r = await getTranslations('agent.aiReview');
  const d = await getDates();
  const params = await searchParams;
  // По умолчанию неразобранные (HDA1, часть Д, находка Б8): разобранное уходит из списка, старое не выпадает.
  const scope = params.scope === 'all' ? 'all' : 'open';
  const list = await aiReviewList(staff, { scope, ...(params.before ? { before: params.before } : {}) }).catch(() => aiReviewList(staff, { scope }));
  const canReview = REVIEWERS.includes(staff.actor.staffRole);
  const results = Object.fromEntries(AI_REVIEW_RESULTS.map((value) => [value, r(`results.${value}`)]));

  const section = (key: 'flagged' | 'lowRated' | 'sample', rows: AiReviewRow[]) => (
    <Card key={key} data-testid={`ai-review-${key}`}>
      <CardContent className="flex flex-col gap-3 overflow-x-auto pt-6">
        <h2 className="font-semibold">{r(key)}</h2>
        {rows.length === 0 ? (
          <EmptyState size="compact" text={r('empty')} />
        ) : (
          <table className="w-full text-sm">
            <caption className="sr-only">{r(key)}</caption>
            <thead>
              <tr className="border-b border-border">
                <th scope="col" className={head}>{r('columns.ticket')}</th>
                <th scope="col" className={head}>{r('columns.solution')}</th>
                <th scope="col" className={head}>{r('columns.reason')}</th>
                <th scope="col" className={head}>{r('columns.rating')}</th>
                <th scope="col" className={head}>{r('columns.result')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={`${key}-${row.runId}`} className="border-b border-border last:border-0" data-number={row.number}>
                  <td className={cell}>
                    <TicketRef number={row.number} />
                    <span className="block text-xs text-muted-foreground">{d.dateTime(row.createdOn)}</span>
                  </td>
                  <td className={cell}>
                    {row.solutionNumber ? (
                      <Link href={`/agent/solutions/${row.solutionNumber}`} className="text-link hover:underline">
                        #{row.solutionNumber}
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">{row.solutionId ? '' : r('noSolution')}</span>
                    )}
                  </td>
                  <td className={cell}>
                    {row.flagReason ? t(`ticket.flag.reasons.${row.flagReason}`) : <span className="text-muted-foreground">{r('noReason')}</span>}
                    {row.flagComment && <span className="block break-words text-xs text-secondary-foreground">{row.flagComment}</span>}
                  </td>
                  <td className={cell}>{row.rating ?? ''}</td>
                  <td className={cell}>
                    {canReview ? (
                      <ReviewRowForm
                        runId={row.runId}
                        current={row.reviewResult}
                        labels={{
                          choose: r('choose'),
                          save: r('save'),
                          saved: r('done'),
                          aria: r('resultLabel', { ticket: formatTicketRef(row.number) }),
                          results,
                          errors: { forbidden: r('errors.forbidden'), invalid_input: r('errors.invalid_input') },
                        }}
                      />
                    ) : (
                      (row.reviewResult ? r(`results.${row.reviewResult}`) : <span className="text-muted-foreground">{r('noResult')}</span>)
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </CardContent>
    </Card>
  );

  return (
    <>
      <PageHeader title={r('title')} breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: r('title') }]} breadcrumbsLabel={t('breadcrumbs')} />
      <div className="flex flex-col gap-4">
        <p className="text-secondary-foreground">{r('intro')}</p>
        <FilterChips
          label={r('scopeLabel')}
          current={scope}
          items={[
            { key: 'open', href: '/agent/ai-review', label: r('scopeOpen') },
            { key: 'all', href: '/agent/ai-review?scope=all', label: r('scopeAll') },
          ]}
        />
        {section('flagged', list.flagged)}
        {list.nextBefore && (
          <Link href={`/agent/ai-review?${new URLSearchParams({ ...(scope === 'all' ? { scope } : {}), before: list.nextBefore }).toString()}`} className="self-start text-link underline" data-testid="ai-review-more">
            {r('moreFlagged')}
          </Link>
        )}
        {section('lowRated', list.lowRated)}
        {section('sample', list.sample)}
      </div>
    </>
  );
}
