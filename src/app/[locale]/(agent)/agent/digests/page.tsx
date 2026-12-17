import { localizedTitle } from '@/i18n/page-metadata';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { firstParam } from '@/lib/search-params';
import { REPORT_KINDS } from '@/modules/hda/api/constants';
import { listDigests } from '@/modules/hda/api/digests';
import { requireStaffActor } from '@/modules/hdu/api';
import { AgentMark } from '@/ui/components/AgentMark';

import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Table, THead, Th, Tr, Td } from '@/ui/components/DataTable';
import { Pagination } from '@/ui/components/Pagination';

export const generateMetadata = localizedTitle('agent.digests.title');

// Раздел "Сводки" (ТЗ 8.12 "Сводки", образец "Список"; FR-AGT-04, 07; план M8b, задача 10, решения 22, 23): сводки
// AI-сотрудника новые сверху с датой, видом, автором и пометкой "не проверено" или "просмотрено". Видят все
// сотрудники. Фильтр вида и пометки обычной формой GET; таблица прокручивается вбок внутри карточки.

const STATUSES = ['unverified', 'reviewed'] as const;

export default async function DigestsPage({ searchParams }: { searchParams: Promise<{ kind?: string; status?: string; after?: string }> }) {
  const staff = await requireStaffActor();
  const t = await getTranslations('agent');
  const s = await getTranslations('agent.digests');
  const c = await getTranslations('common');
  const d = await getDates();
  const search = await searchParams;
  const kindRaw = firstParam(search.kind) ?? '';
  const statusRaw = firstParam(search.status) ?? '';
  const kind = (REPORT_KINDS as readonly string[]).includes(kindRaw) ? (kindRaw as (typeof REPORT_KINDS)[number]) : undefined;
  const status = (STATUSES as readonly string[]).includes(statusRaw) ? (statusRaw as (typeof STATUSES)[number]) : undefined;
  const after = /^[0-9a-f-]{36}$/i.test(firstParam(search.after) ?? '') ? firstParam(search.after) : undefined;
  const { items, nextCursor } = await listDigests(staff, { ...(kind ? { kind } : {}), ...(status ? { status } : {}), ...(after ? { cursor: after } : {}) });
  const pageHref = (cursor?: string) => {
    const query = new URLSearchParams({ ...(kind ? { kind } : {}), ...(status ? { status } : {}), ...(cursor ? { after: cursor } : {}) }).toString();
    return query ? `/agent/digests?${query}` : '/agent/digests';
  };
  return (
    <>
      <PageHeader title={s('title')} breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: s('title') }]} breadcrumbsLabel={t('breadcrumbs')} />
      <div className="flex flex-col gap-4">
        <p className="text-secondary-foreground">{s('intro')}</p>
        <form method="get" className="flex flex-wrap items-end gap-3" aria-label={s('filters.label')}>
          <div className="flex flex-col gap-1">
            <Label htmlFor="digests-kind">{s('filters.kind')}</Label>
            <Select id="digests-kind" name="kind" defaultValue={kind ?? ''}>
              <option value="">{s('filters.any')}</option>
              {REPORT_KINDS.map((value) => (
                <option key={value} value={value}>
                  {s(`kinds.${value}`)}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="digests-status">{s('filters.status')}</Label>
            <Select id="digests-status" name="status" defaultValue={status ?? ''}>
              <option value="">{s('filters.any')}</option>
              {STATUSES.map((value) => (
                <option key={value} value={value}>
                  {s(`statuses.${value}`)}
                </option>
              ))}
            </Select>
          </div>
          <SubmitButton variant="secondary">
            {s('filters.apply')}
          </SubmitButton>
        </form>
        {items.length === 0 ? (
          <Card>
            <EmptyState title={s('empty')} text={s('emptyText')} />
          </Card>
        ) : (
          <Card className="overflow-x-auto">
            <Table aria-label={s('title')} data-testid="agent-digests">
              <THead>
                <tr>
                  {(['date', 'kind', 'title', 'mark'] as const).map((column) => (
                    <Th key={column}>
                      {s(`columns.${column}`)}
                    </Th>
                  ))}
                </tr>
              </THead>
              <tbody>
                {items.map((row) => (
                  <Tr key={row.id} data-digest-row={row.id}>
                    <Td className="whitespace-nowrap">{d.dateTime(row.createdOn)}</Td>
                    <Td>{s(`kinds.${row.kind}`)}</Td>
                    <Td className="break-words">
                      <Link href={`/agent/digests/${row.id}`} className="text-link underline underline-offset-2">
                        {row.title}
                      </Link>
                    </Td>
                    <Td>{row.status === 'reviewed' ? <StatusLabel tone="green">{s('statuses.reviewed')}</StatusLabel> : <AgentMark label={t('aiStaff.mark')} />}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          </Card>
        )}
        {/* Листание по курсору общим Pagination (HDA2, Д1): в начало и дальше, отборы сохраняются. */}
        <Pagination
          label={s('pages')}
          labels={{ prev: c('pagination.prev'), next: c('pagination.next'), first: c('pagination.first'), page: c.raw('pagination.page') as string }}
          {...(after ? { firstHref: pageHref() } : {})}
          {...(nextCursor ? { nextHref: pageHref(nextCursor) } : {})}
        />
      </div>
    </>
  );
}
