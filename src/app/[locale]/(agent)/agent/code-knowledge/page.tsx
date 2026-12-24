import { getLocale, getTranslations } from 'next-intl/server';
import { localizedTitle } from '@/i18n/page-metadata';
import { aiPercent } from '@/lib/ai-format';
import { Link } from '@/i18n/navigation';
import { codeKnowledgeMetrics, listCodeEntries } from '@/modules/hda/api/code-knowledge';
import { CODE_READER_ROLES } from '@/modules/hda/api/constants';
import { requireStaffActor } from '@/modules/hdu/api';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { PageHeader } from '@/ui/components/PageHeader';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { Table, THead, Th, Tr, Td, TableFrame } from '@/ui/components/DataTable';
import { Pagination } from '@/ui/components/Pagination';
import { SectionTitle } from '@/ui/components/typography';
import { CodeTabs, TicketReturn } from './CodeTabs';
import { CodeFilters } from './CodeFilters';
import { CODE_CHANGE_TONE, CODE_STATUS_TONE } from './status-tone';
import { deskHref, deskPath, parseDesk, type Search } from './desk';

export const generateMetadata = localizedTitle('agent.codeKnowledge.title');

export default async function CodeKnowledgePage({ searchParams }: { searchParams: Promise<Search> }) {
  const staff = await requireStaffActor({ roles: [...CODE_READER_ROLES] });
  const desk = parseDesk(await searchParams);
  const { ticket, ...filters } = desk;
  const { page } = desk;
  const [t, s, c, locale, list, metrics] = await Promise.all([
    getTranslations('agent'), getTranslations('agent.codeKnowledge'), getTranslations('common'), getLocale(),
    listCodeEntries(staff, filters), codeKnowledgeMetrics(staff, { days: 30 }),
  ]);
  const reset = deskHref(parseDesk({}), { ticket, status: ticket ? 'approved' : 'draft' });
  const pageHref = (n: number) => deskHref(desk, { page: n });
  const other = list.counts.all > 0 && list.counts[desk.status] === 0;
  return (
    <>
      <PageHeader title={s('title')} breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: s('title') }]} breadcrumbsLabel={t('breadcrumbs')}
        action={ticket ? <TicketReturn number={ticket} /> : undefined} />
      <div className="flex min-w-0 flex-col gap-3">
        <CodeTabs current="queue" desk={desk} />
        <CodeFilters desk={desk} counts={list.counts} modules={list.modules} reset={reset} />
        {list.items.length === 0 ? (
          <Card>
            {other || deskHref(desk) !== reset || ticket ? (
              <EmptyState kind="no-results" title={s('desk.empty')} text={other ? s('desk.other') : s('desk.searchHint')}
                reset={other || deskHref(desk) === reset ? { href: deskHref(desk, { status: 'all', page: 0 }), label: s('desk.showAll') } : { href: reset, label: s('desk.reset') }} />
            ) : <EmptyState title={s('empty')} text={s('emptyText')} />}
          </Card>
        ) : (
          <TableFrame label={s('title')} className="@container">
            <Table aria-label={s('tabs.queue')} data-testid="code-entries" className="@max-4xl:block">
              <THead className="@max-4xl:sr-only">
                <tr>
                  <Th>{s('desk.message')}</Th>
                  <Th>{s('columns.module')}</Th>
                  <Th>{s('columns.kind')}</Th>
                  <Th>{s('columns.confidence')}</Th>
                  <Th>{s('columns.status')}</Th>
                </tr>
              </THead>
              <tbody className="@max-4xl:block">
                {list.items.map(row => (
                  <Tr key={row.key} data-code-entry={row.key} className="group relative focus-within:bg-accent @max-4xl:flex @max-4xl:flex-wrap @max-4xl:items-center @max-4xl:gap-x-3 @max-4xl:gap-y-1.5 @max-4xl:p-3">
                    <Td className="min-w-0 @4xl:w-2/5 @max-4xl:w-full @max-4xl:h-auto @max-4xl:p-0">
                      <span className="block break-words font-semibold group-hover:text-link wrap-anywhere">{row.templates[locale] ?? row.templates.ru ?? Object.values(row.templates)[0]}</span>
                      <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                        {row.code && <span className="rounded-control bg-card-soft px-1.5 py-0.5 font-mono text-secondary-foreground">{row.code}</span>}
                        <Link href={deskHref(desk, {}, `${deskPath}/${encodeURIComponent(row.key)}`)} prefetch={false}
                          className="break-all font-medium text-link after:absolute after:inset-0 hover:underline focus-visible:underline">{row.key}</Link>
                      </span>
                    </Td>
                    <Td className="break-all text-secondary-foreground @max-4xl:h-auto @max-4xl:p-0">{row.moduleCode ?? s('desk.noModule')}</Td>
                    <Td className="@max-4xl:h-auto @max-4xl:p-0">{s(`kinds.${row.kind}`)}</Td>
                    <Td className="tabular-nums text-secondary-foreground @max-4xl:h-auto @max-4xl:p-0">
                      <span className="@4xl:sr-only">{s('columns.confidence')} </span>{aiPercent(row.confidence, locale)}
                    </Td>
                    <Td className="@max-4xl:w-full @max-4xl:h-auto @max-4xl:p-0">
                      <span className="flex flex-wrap gap-1">
                        <StatusLabel tone={CODE_STATUS_TONE[row.status]}>{s(`statuses.${row.status}`)}</StatusLabel>
                        {row.highlighted && <StatusLabel tone={CODE_CHANGE_TONE}>{s(`changes.${row.changeKind === 'changed' ? 'changed' : 'new'}`)}</StatusLabel>}
                      </span>
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          </TableFrame>
        )}
        <Pagination label={s('pages')}
          labels={{ prev: c('pagination.prev'), next: c('pagination.next'), first: c('pagination.first'), page: c.raw('pagination.page') as string }}
          {...(page > 1 ? { firstHref: pageHref(0) } : {})}
          {...(page > 0 ? { prevHref: pageHref(page - 1) } : {})}
          {...(list.hasMore && page < 1000 ? { nextHref: pageHref(page + 1) } : {})}
        />
        <Card className="flex flex-col gap-2 px-4 py-3 text-sm" data-code-metrics>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
            <SectionTitle size="sub">{s('metrics.title', { days: metrics.days })}</SectionTitle>
            <span>{s('metrics.share', { matched: metrics.fromTemplate, total: metrics.withSignature })}</span>
            <span>{s('metrics.solutions', { count: metrics.solutionsFromEntries })}</span>
            <span>{s('drafts', { count: list.drafts })}</span>
          </div>
          <details className="text-secondary-foreground">
            <summary className="cursor-pointer text-link">{s('desk.about')}</summary>
            <p className="mt-2">{s('intro')}</p>
          </details>
        </Card>
      </div>
    </>
  );
}
