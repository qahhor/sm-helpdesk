import { Building2, ChevronRight, MessagesSquare, ShieldAlert } from 'lucide-react';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { localizedTitle } from '@/i18n/page-metadata';
import { canWorkCandidates, listCandidates } from '@/modules/hda/api/candidate-actions';
import { listActiveModules } from '@/modules/hdr/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { PageHeader } from '@/ui/components/PageHeader';
import { Table, THead, Th, Tr, Td } from '@/ui/components/DataTable';
import { Pagination } from '@/ui/components/Pagination';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { CandidateFilters } from './CandidateFilters';
import { candidateHref, type QueueParams, readQueue, tones } from './queue';

export const generateMetadata = localizedTitle('agent.candidates.title');

export default async function AgentCandidatesPage({ searchParams }: { searchParams: Promise<QueueParams> }) {
  const staff = await requireStaffActor();
  if (!(await canWorkCandidates(staff))) notFound();
  const t = await getTranslations('agent');
  const s = await getTranslations('agent.candidates');
  const desk = await getTranslations('agent.candidates.desk');
  const c = await getTranslations('common');
  const locale = await getLocale();
  const queue = readQueue(await searchParams);
  const [{ rows, next, counts }, modules, d] = await Promise.all([
    listCandidates(staff, queue), listActiveModules(staff.actor, locale), getDates(),
  ]);
  const moduleName = new Map(modules.map((m) => [m.moduleId, m.name]));
  const hasMatches = Object.values(counts).some(Boolean);
  const filtered = !!(queue.q || queue.moduleId || queue.locale || queue.focus || queue.after || queue.status !== 'new');
  const first = { ...queue, after: undefined };
  const all = candidateHref({ ...first, status: 'all' });
  const options = queue.moduleId && !moduleName.has(queue.moduleId) ? [...modules, { moduleId: queue.moduleId, name: desk('inactive') }] : modules;
  return (
    <>
      <PageHeader title={s('title')} breadcrumbs={[{ label: t('nav.groups.knowledge') }, { label: s('title') }]} breadcrumbsLabel={t('breadcrumbs')}
        meta={desk('scope')} />
      <div className="@container flex min-w-0 flex-col gap-3">
        <CandidateFilters queue={queue} counts={counts} modules={options} />
        {rows.length === 0 ? (
          <Card>
            {hasMatches && !queue.after ? (
              <EmptyState kind="no-results" title={desk('nothing')} text={desk('tryAgain')} reset={{ href: all, label: desk('allStatuses') }} />
            ) : filtered ? (
              <EmptyState kind="no-results" title={desk('nothing')} text={desk('tryAgain')} reset={{ href: '/agent/candidates', label: desk('reset') }} />
            ) : <EmptyState title={s('empty')} text={s('emptyText')} />}
          </Card>
        ) : (
          <Card className="min-w-0 overflow-hidden">
            <Table aria-label={s('title')} data-testid="agent-candidates" className="@max-4xl:block">
              <THead className="@max-4xl:sr-only">
                <tr>
                  <Th>{s('columns.title')}</Th>
                  <Th>{s('filters.status')}</Th>
                  <Th numeric>{s('columns.sources')}</Th>
                  <Th numeric>{s('columns.orgs')}</Th>
                  <Th>{s('columns.created')}</Th>
                  <Th><span className="sr-only">{s('card')}</span></Th>
                </tr>
              </THead>
              <tbody className="@max-4xl:block">
                {rows.map((row) => {
                  const href = candidateHref(queue, row.candidateId);
                  const status = <StatusLabel tone={tones[row.status]}>{s(`statuses.${row.status}`)}</StatusLabel>;
                  const date = <time dateTime={row.createdOn.toISOString()} title={d.dateTime(row.createdOn)}>{d.date(row.createdOn)}</time>;
                  return (
                    <Tr key={row.candidateId} className="group relative @max-4xl:block" data-status={row.status}>
                      <Td className="w-full min-w-0 py-3 @max-4xl:block @max-4xl:h-auto @max-4xl:pe-9">
                        <Link href={href} className="rounded-control font-semibold wrap-anywhere text-foreground underline-offset-2 after:absolute after:inset-0 group-hover:text-link hover:underline focus-visible:ring-2 focus-visible:ring-ring" lang={row.locale}>
                          {row.title}
                        </Link>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption wrap-anywhere text-secondary-foreground">
                          <span>{row.moduleId ? moduleName.get(row.moduleId) ?? desk('inactive') : desk('noModule')}</span>
                          <span>{row.locale.toUpperCase()}</span>
                          {row.findingCount > 0 && <span className="inline-flex items-center gap-1 font-medium text-label-orange-fg">
                            <ShieldAlert aria-hidden className="size-3.5" />{desk('check')} ({row.findingCount})
                          </span>}
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-secondary-foreground @4xl:hidden">
                          {status}
                          <span className="inline-flex items-center gap-1"><MessagesSquare aria-hidden className="size-4" /><span className="sr-only">{s('columns.sources')} </span>{row.sourceCount}</span>
                          <span className="inline-flex items-center gap-1"><Building2 aria-hidden className="size-4" /><span className="sr-only">{s('columns.orgs')} </span>{row.orgCount}</span>
                          {date}
                        </div>
                      </Td>
                      <Td className="@max-4xl:hidden">{status}</Td>
                      <Td numeric className="font-semibold @max-4xl:hidden">{row.sourceCount}</Td>
                      <Td numeric className="@max-4xl:hidden">{row.orgCount}</Td>
                      <Td className="whitespace-nowrap text-secondary-foreground @max-4xl:hidden">{date}</Td>
                      <Td className="pointer-events-none text-link @max-4xl:absolute @max-4xl:inset-y-0 @max-4xl:end-0 @max-4xl:flex @max-4xl:h-auto @max-4xl:items-center">
                        <ChevronRight aria-hidden className="size-4" />
                      </Td>
                    </Tr>
                  );
                })}
              </tbody>
            </Table>
          </Card>
        )}
        <Pagination label={s('pages')}
          labels={{ prev: c('pagination.prev'), next: c('pagination.next'), first: c('pagination.first'), page: c.raw('pagination.page') as string }}
          {...(queue.after ? { firstHref: candidateHref(first) } : {})}
          {...(next ? { nextHref: candidateHref({ ...queue, after: next }) } : {})}
        />
      </div>
    </>
  );
}
