import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import { aiPercent } from '@/lib/ai-format';
import { Link } from '@/i18n/navigation';
import { firstParam } from '@/lib/search-params';
import { codeKnowledgeMetrics, listCodeEntries } from '@/modules/hda/api/code-knowledge';
import { CODE_ENTRY_STATUSES, CODE_READER_ROLES } from '@/modules/hda/api/constants';
import { requireStaffActor } from '@/modules/hdu/api';

import { Card, CardContent } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { CodeTabs } from './CodeTabs';
import { CODE_CHANGE_TONE, CODE_STATUS_TONE } from './status-tone';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Table, THead, Th, Tr, Td } from '@/ui/components/DataTable';
import { Pagination } from '@/ui/components/Pagination';

export const generateMetadata = localizedTitle('agent.codeKnowledge.title');

// Очередь "Знания из кода" (ТЗ 8.12, FR-CODE-03, FR-CODE-15, FR-ADM-15; план M8c, задача 4, решения 23, 24): записи
// каталога ошибок черновиками, новые и изменённые с прошлого сканирования выделены; показатель пользы за 30 дней.
// Видят agent_l2, care, admin. Отбор статуса обычной формой GET.

const METRIC_DAYS = 30;
const FILTERS = [...CODE_ENTRY_STATUSES, 'all'] as const;

export default async function CodeKnowledgePage({ searchParams }: { searchParams: Promise<{ status?: string; page?: string; q?: string }> }) {
  const staff = await requireStaffActor({ roles: [...CODE_READER_ROLES] });
  const t = await getTranslations('agent');
  const s = await getTranslations('agent.codeKnowledge');
  const c = await getTranslations('common');
  const locale = await getLocale();
  const search = await searchParams;
  const statusRaw = firstParam(search.status) ?? 'draft';
  const status = (FILTERS as readonly string[]).includes(statusRaw) ? (statusRaw as (typeof FILTERS)[number]) : 'draft';
  const page = Math.min(1000, Math.max(0, Number.parseInt(firstParam(search.page) ?? '0', 10) || 0));
  const q = (firstParam(search.q) ?? '').trim().slice(0, 200);
  const [list, metrics] = await Promise.all([listCodeEntries(staff, { status, page, ...(q ? { q } : {}) }), codeKnowledgeMetrics(staff, { days: METRIC_DAYS })]);
  const pageHref = (n: number) => `/agent/code-knowledge?${new URLSearchParams({ status, ...(q ? { q } : {}), ...(n > 0 ? { page: String(n) } : {}) }).toString()}`;
  return (
    <>
      <PageHeader title={s('title')} breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: s('title') }]} breadcrumbsLabel={t('breadcrumbs')} />
      <div className="flex flex-col gap-4">
        <p className="text-secondary-foreground">{s('intro')}</p>
        <CodeTabs current="queue" />
        <Card>
          <CardContent className="flex flex-col gap-1 pt-6 text-sm" data-code-metrics>
            <h2 className="font-semibold">{s('metrics.title', { days: metrics.days })}</h2>
            <p>{s('metrics.share', { matched: metrics.fromTemplate, total: metrics.withSignature })}</p>
            <p>{s('metrics.solutions', { count: metrics.solutionsFromEntries })}</p>
            <p className="text-secondary-foreground">{s('drafts', { count: list.drafts })}</p>
          </CardContent>
        </Card>
        <form method="get" className="flex flex-wrap items-end gap-3" aria-label={s('filters.label')}>
          <div className="flex flex-col gap-1">
            <Label htmlFor="code-status">{s('filters.status')}</Label>
            <Select id="code-status" name="status" defaultValue={status}>
              {FILTERS.map((value) => (
                <option key={value} value={value}>
                  {value === 'all' ? s('filters.all') : s(`statuses.${value}`)}
                </option>
              ))}
            </Select>
          </div>
          {/* Поиск по ключу и коду ошибки (HDA1, часть И, У7): каталог в тысячи записей иначе листается вслепую. */}
          <div className="flex flex-col gap-1">
            <Label htmlFor="code-q">{s('filters.search')}</Label>
            <Input id="code-q" name="q" type="search" defaultValue={q} maxLength={200} />
          </div>
          <SubmitButton variant="secondary">
            {s('filters.apply')}
          </SubmitButton>
        </form>
        {list.items.length === 0 ? (
          <Card>
            <EmptyState title={s('empty')} text={s('emptyText')} />
          </Card>
        ) : (
          <Card className="overflow-x-auto">
            <Table aria-label={s('tabs.queue')} data-testid="code-entries">
              <THead>
                <tr>
                  {(['key', 'code', 'module', 'kind', 'confidence', 'status'] as const).map((column) => (
                    <Th key={column}>
                      {s(`columns.${column}`)}
                    </Th>
                  ))}
                </tr>
              </THead>
              <tbody>
                {list.items.map((row) => (
                  <Tr key={row.key} data-code-entry={row.key}>
                    <Td className="break-all">
                      <Link href={`/agent/code-knowledge/${encodeURIComponent(row.key)}`} className="text-link underline underline-offset-2">
                        {row.key}
                      </Link>
                    </Td>
                    <Td className="whitespace-nowrap">{row.code ?? ''}</Td>
                    <Td>{row.moduleCode ?? ''}</Td>
                    <Td>{s(`kinds.${row.kind}`)}</Td>
                    <Td className="tabular-nums">{aiPercent(row.confidence, locale)}</Td>
                    <Td>
                      <span className="flex flex-wrap gap-1">
                        <StatusLabel tone={CODE_STATUS_TONE[row.status]}>{s(`statuses.${row.status}`)}</StatusLabel>
                        {row.highlighted && <StatusLabel tone={CODE_CHANGE_TONE}>{s(`changes.${row.changeKind === 'changed' ? 'changed' : 'new'}`)}</StatusLabel>}
                      </span>
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          </Card>
        )}
        {/* Листание общим Pagination (HDA2, Д1): числа страниц каталог не считает, поэтому в начало, назад и дальше. */}
        <Pagination
          label={s('pages')}
          labels={{ prev: c('pagination.prev'), next: c('pagination.next'), first: c('pagination.first'), page: c.raw('pagination.page') as string }}
          {...(page > 1 ? { firstHref: pageHref(0) } : {})}
          {...(page > 0 ? { prevHref: pageHref(page - 1) } : {})}
          {...(list.hasMore ? { nextHref: pageHref(page + 1) } : {})}
        />
      </div>
    </>
  );
}
