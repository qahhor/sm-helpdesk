import { localizedTitle } from '@/i18n/page-metadata';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { isHduError, ORG_PAGE_SIZE, requireStaffActor, searchOrganizations } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';

import { listFooter } from '@/ui/components/list-footer';
import { listRange } from '@/ui/hotkeys/rows';
import { Table, TableFrame, Td, Th, THead, Tr } from '@/ui/components/DataTable';
import { EmptyState } from '@/ui/components/EmptyState';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { ListPage } from '@/ui/components/ListPage';
import { ListToolbar } from '@/ui/components/ListToolbar';
import { Pagination } from '@/ui/components/Pagination';
import { firstParam } from '@/lib/search-params';
import { SubmitButton } from '@/ui/components/SubmitButton';

export const generateMetadata = localizedTitle('agent.orgs.title');

// Организации клиентов в рабочем месте (FR-ID-13): поиск по названию, ИНН и идентификатору компании.
// Видят все сотрудники-люди. По 50 строк на странице. Шаблон списка ListPage (план U1; решение 0303).
export default async function OrganizationsPage({ searchParams }: PageProps<'/[locale]/agent/organizations'>) {
  const staff = await requireStaffActor();
  const params = await searchParams;
  const query = firstParam(params.q) ?? '';
  const page = Number(firstParam(params.page) ?? '1');
  const t = await getTranslations('agent');
  const c = await getTranslations('common');

  let result: Awaited<ReturnType<typeof searchOrganizations>> | null = null;
  try {
    result = await searchOrganizations(staff, { query, page: Number.isFinite(page) ? page : 1 });
  } catch (error) {
    if (!isHduError(error) || error.code !== 'invalid_input') throw error;
  }
  const pageHref = (target: number) => `/agent/organizations?${new URLSearchParams({ ...(query ? { q: query } : {}), page: String(target) })}`;

  return (
    <ListPage
      title={t('orgs.title')}
      breadcrumbs={[{ label: t('nav.groups.clients') }, { label: t('orgs.title') }]}
      breadcrumbsLabel={t('breadcrumbs')}
      notices={!result ? <Alert tone="danger">{t('orgs.invalid')}</Alert> : undefined}
      toolbar={
        <form method="get" role="search">
          <ListToolbar
            search={
              <div className="flex max-w-md flex-1 items-end gap-2">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <Label htmlFor="org-search">{t('orgs.search')}</Label>
                  <Input id="org-search" name="q" defaultValue={query} maxLength={100} placeholder={t('orgs.searchHint')} />
                </div>
                <SubmitButton variant="secondary">
                  {t('orgs.find')}
                </SubmitButton>
              </div>
            }
            filters={
              query ? (
                <Link href="/agent/organizations" className="text-sm text-link underline-offset-2 hover:underline">
                  {c('list.resetFilters')}
                </Link>
              ) : undefined
            }
          />
        </form>
      }
      empty={
        result && result.items.length === 0 ? (
          <EmptyState
            kind={query ? 'no-results' : 'empty'}
            title={t('orgs.emptyTitle')}
            text={t(result.searchTooShort ? 'orgs.searchTooShort' : 'orgs.emptyText')}
            {...(query ? { reset: { href: '/agent/organizations', label: c('list.resetFilters') } } : {})}
          />
        ) : undefined
      }
      pagination={
        result ? (
          <Pagination
            label={t('orgs.pages')}
            labels={{ prev: c('pagination.prev'), next: c('pagination.next'), first: c('pagination.first'), page: c.raw('pagination.page') as string }}
            prevHref={page > 1 ? pageHref(page - 1) : undefined}
            nextHref={result.hasMore ? pageHref(page + 1) : undefined}
          />
        ) : undefined
      }
    >
      {result && (
        <TableFrame label={t('orgs.title')} footer={await listFooter(listRange(Number.isFinite(page) ? page : 1, ORG_PAGE_SIZE, result.items.length))}>
          <Table data-orgs-table="">
            <caption className="sr-only">{t('orgs.title')}</caption>
            <THead>
              <tr>
                <Th>{t('orgs.name')}</Th>
                <Th>{t('orgs.inn')}</Th>
                <Th>{t('orgs.server')}</Th>
                <Th>{t('orgs.category')}</Th>
                <Th>{t('orgs.members')}</Th>
                <Th>{t('orgs.state')}</Th>
              </tr>
            </THead>
            <tbody>
              {result.items.map((org) => (
                <Tr key={org.orgId} data-org={org.orgId}>
                  <Td className="min-w-48">
                    <Link href={`/agent/organizations/${org.orgId}`} className="font-medium text-link underline-offset-2 hover:underline">
                      {org.name}
                    </Link>
                  </Td>
                  <Td className="whitespace-nowrap tabular-nums">{org.inn ?? t('orgs.none')}</Td>
                  <Td>{org.serverName}</Td>
                  <Td>{org.category ?? t('orgs.none')}</Td>
                  <Td className="tabular-nums">{org.memberCount}</Td>
                  <Td className="whitespace-nowrap">{t(`orgs.states.${org.state}`)}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </TableFrame>
      )}
    </ListPage>
  );
}
