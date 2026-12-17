import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { aiPercent } from '@/lib/ai-format';
import { firstParam } from '@/lib/search-params';
import { AI_REVIEW_RESULTS } from '@/modules/hda/api/constants';
import { AI_REVIEW_LISTS, type AiReviewList, aiReviewList } from '@/modules/hda/api/review';
import { requireStaffActor } from '@/modules/hdu/api';
import { Card, CardContent } from '@/ui/components/card';
import { PageHeader } from '@/ui/components/PageHeader';
import { formatTicketRef, ticketPath } from '@/lib/ticket-ref';
import { TicketRef } from '@/ui/components/TicketRef';
import { SolutionRef } from '@/ui/components/SolutionRef';
import { EmptyState } from '@/ui/components/EmptyState';
import { FilterChips } from '@/ui/components/FilterChips';
import { Pagination } from '@/ui/components/Pagination';
import { Table, THead, Th, Tr, Td } from '@/ui/components/DataTable';
import { ReviewRowForm } from './ReviewRowForm';

export const generateMetadata = localizedTitle('agent.aiReview.title');

// "Разбор ответов AI" (FR-AI-16, экран "Сводки и разбор ответов AI"; план M5b, задача 8). Три списка: ответы,
// отмеченные сотрудниками как неверные, ответы в обращениях с оценкой ниже 4 и последние ответы за две недели для
// просмотра первых недель пилота (15.6). Итог разбора пишут вторая линия, care и администратор.
// HDA2, У6 (решение 0568): один список за раз, выбор быстрыми фильтрами, у каждого списка свой курсор; вызов стоит
// только в одном списке. В строке вид ответа, уверенность, что было после ответа и ссылка на сообщение помощника.

const REVIEWERS: readonly string[] = ['agent_l2', 'care', 'admin'];
/** Ключ текста заголовка списка. */
const TITLE: Record<AiReviewList, 'flagged' | 'lowRated' | 'sample'> = { flagged: 'flagged', low_rated: 'lowRated', sample: 'sample' };

export default async function AiReviewPage({ searchParams }: { searchParams: Promise<{ list?: string; scope?: string; before?: string }> }) {
  const staff = await requireStaffActor();
  const t = await getTranslations('agent');
  const r = await getTranslations('agent.aiReview');
  const c = await getTranslations('common');
  const d = await getDates();
  const locale = await getLocale();
  const params = await searchParams;
  const listParam = firstParam(params.list);
  const list: AiReviewList = (AI_REVIEW_LISTS as readonly string[]).includes(listParam ?? '') ? (listParam as AiReviewList) : 'flagged';
  // По умолчанию неразобранные (HDA1, часть Д, находка Б8): разобранное уходит из списка, старое не выпадает.
  const scope = firstParam(params.scope) === 'all' ? 'all' : 'open';
  const before = firstParam(params.before);
  const page = await aiReviewList(staff, { list, scope, ...(before ? { before } : {}) }).catch(() => aiReviewList(staff, { list, scope }));
  const canReview = REVIEWERS.includes(staff.actor.staffRole);
  const results = Object.fromEntries(AI_REVIEW_RESULTS.map((value) => [value, r(`results.${value}`)]));
  const href = (next: { list?: AiReviewList; scope?: string; before?: string }) => {
    const query = new URLSearchParams({
      ...((next.list ?? list) !== 'flagged' ? { list: next.list ?? list } : {}),
      ...((next.scope ?? scope) === 'all' ? { scope: 'all' } : {}),
      ...(next.before ? { before: next.before } : {}),
    }).toString();
    return query ? `/agent/ai-review?${query}` : '/agent/ai-review';
  };
  const title = r(TITLE[list]);

  return (
    <>
      <PageHeader title={r('title')} breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: r('title') }]} breadcrumbsLabel={t('breadcrumbs')} />
      <div className="flex flex-col gap-4">
        <p className="text-secondary-foreground">{r('intro')}</p>
        <FilterChips label={r('listLabel')} current={list} items={AI_REVIEW_LISTS.map((key) => ({ key, href: href({ list: key }), label: r(TITLE[key]) }))} />
        <FilterChips
          label={r('scopeLabel')}
          current={scope}
          items={[
            { key: 'open', href: href({ scope: 'open' }), label: r('scopeOpen') },
            { key: 'all', href: href({ scope: 'all' }), label: r('scopeAll') },
          ]}
        />
        <Card data-testid={`ai-review-${TITLE[list]}`}>
          <CardContent className="flex flex-col gap-3 overflow-x-auto pt-6">
            <h2 className="font-semibold">{title}</h2>
            {page.rows.length === 0 ? (
              // Пустой список неразобранных значит, что всё разобрано, а не что ответов не было.
              <EmptyState size="compact" text={scope === 'open' && !before ? r('emptyOpen') : r('empty')} />
            ) : (
              <Table>
                <caption className="sr-only">{title}</caption>
                <THead>
                  <tr>
                    {(['ticket', 'answer', 'reason', 'after', 'rating', 'result'] as const).map((column) => (
                      <Th key={column}>{r(`columns.${column}`)}</Th>
                    ))}
                  </tr>
                </THead>
                <tbody>
                  {page.rows.map((row) => (
                    <Tr key={row.runId} data-number={row.number}>
                      <Td className="align-top">
                        <TicketRef number={row.number} />
                        <span className="block text-xs text-muted-foreground">{d.dateTime(row.createdOn)}</span>
                      </Td>
                      <Td className="align-top" data-review-answer={row.decision ?? undefined}>
                        <span className="block">{row.decision ? r(`kinds.${row.decision}`) : r('kinds.unknown')}</span>
                        {row.solutionNumber ? (
                          <SolutionRef number={row.solutionNumber} variant="standalone" className="block" />
                        ) : (
                          <span className="block text-muted-foreground">{row.solutionId ? r('solutionNoNumber') : r('noSolution')}</span>
                        )}
                        {row.confidence !== null && <span className="block text-xs text-secondary-foreground">{r('confidence', { value: aiPercent(row.confidence, locale) })}</span>}
                        {row.messageId && (
                          <Link href={`${ticketPath(row.number)}#message-${row.messageId}`} className="block text-xs text-link underline" aria-label={r('openMessageFor', { ticket: formatTicketRef(row.number) })}>
                            {r('openMessage')}
                          </Link>
                        )}
                      </Td>
                      <Td className="align-top">
                        {row.flagReason ? t(`ticket.flag.reasons.${row.flagReason}`) : <span className="text-muted-foreground">{r('noReason')}</span>}
                        {row.flagComment && <span className="block break-words text-xs text-secondary-foreground">{row.flagComment}</span>}
                      </Td>
                      <Td className="align-top">{row.handoffReason ? t(`ticket.aiReasons.${row.handoffReason}`) : <span className="text-muted-foreground">{r('noHandoff')}</span>}</Td>
                      <Td className="align-top">{row.rating ?? ''}</Td>
                      <Td className="align-top">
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
                              errors: { forbidden: r('errors.forbidden'), invalid_input: r('errors.invalid_input'), conflict: r('errors.conflict') },
                            }}
                          />
                        ) : row.reviewResult ? (
                          r(`results.${row.reviewResult}`)
                        ) : (
                          <span className="text-muted-foreground">{r('noResult')}</span>
                        )}
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            )}
          </CardContent>
        </Card>
        {/* Листание по курсору общим Pagination (HDA2, Д1): в начало и дальше, список и охват сохраняются. */}
        <Pagination
          label={r('pages')}
          labels={{ prev: c('pagination.prev'), next: c('pagination.next'), first: c('pagination.first'), page: c.raw('pagination.page') as string }}
          {...(before ? { firstHref: href({}) } : {})}
          {...(page.nextBefore ? { nextHref: href({ before: page.nextBefore }) } : {})}
        />
      </div>
    </>
  );
}
