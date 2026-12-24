import { getTranslations } from 'next-intl/server';
import { localizedTitle } from '@/i18n/page-metadata';
import { listOrganizations, ORG_PAGE_SIZE, requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { EmptyState } from '@/ui/components/EmptyState';
import { ListPage } from '@/ui/components/ListPage';
import { Pagination } from '@/ui/components/Pagination';
import { listRange } from '@/ui/hotkeys/rows';
import { orgListHref, orgPath, readOrgDesk, ticketWriters } from './desk';
import { OrgFilters } from './OrgFilters';
import { OrganizationTable } from './OrganizationTable';

export const generateMetadata = localizedTitle('agent.orgs.title');

export default async function OrganizationsPage({ searchParams }: PageProps<'/[locale]/agent/organizations'>) {
  const staff = await requireStaffActor();
  const desk = readOrgDesk(await searchParams);
  const { q, ...filters } = desk;
  const [t, c, result] = await Promise.all([
    getTranslations('agent'),
    getTranslations('common'),
    q.length > 100 ? null : listOrganizations(staff, { query: q, ...filters }),
  ]);
  const listHref = orgListHref(desk);
  const pageHref = (page: number) => orgListHref({ ...desk, page });
  const total = result?.counts[desk.state] ?? 0;
  const other = result && !total && result.counts.all > 0;
  const emptyText = result?.searchTooShort ? 'orgs.searchTooShort'
    : total ? 'orgs.desk.outside' : other ? 'orgs.desk.other'
      : listHref !== orgPath ? 'orgs.desk.hint' : 'orgs.desk.noOrgs';
  const reset = total ? { href: pageHref(1), label: t('orgs.desk.first') }
    : other ? { href: orgListHref({ ...desk, page: 1, state: 'all' }), label: t('orgs.desk.showAll') }
      : { href: orgPath, label: c('list.resetFilters') };
  return (
    <ListPage
      title={t('orgs.title')}
      breadcrumbs={[{ label: t('nav.groups.clients') }, { label: t('orgs.title') }]}
      breadcrumbsLabel={t('breadcrumbs')}
      notices={!result ? <Alert tone="danger">{t('orgs.invalid')}</Alert> : undefined}
      toolbar={<OrgFilters desk={desk} servers={result?.servers ?? []} counts={result?.searchTooShort ? undefined : result?.counts} />}
      empty={result && !result.items.length ? (
        <EmptyState kind={listHref !== orgPath ? 'no-results' : 'empty'} title={t('orgs.emptyTitle')}
          text={t(emptyText)} {...(listHref !== orgPath ? { reset } : {})} />
      ) : undefined}
      pagination={total > ORG_PAGE_SIZE && result?.items.length ? (
        <Pagination label={t('orgs.pages')}
          labels={{ prev: c('pagination.prev'), next: c('pagination.next'), first: c('pagination.first'), page: c.raw('pagination.page') as string }}
          page={desk.page} pageCount={Math.min(10000, Math.ceil(total / ORG_PAGE_SIZE))} pageHref={pageHref} />
      ) : undefined}
    >
      {result && <OrganizationTable items={result.items} canWrite={ticketWriters.has(staff.actor.staffRole)} listHref={listHref}
        range={{ ...listRange(desk.page, ORG_PAGE_SIZE, result.items.length), total }} />}
    </ListPage>
  );
}
