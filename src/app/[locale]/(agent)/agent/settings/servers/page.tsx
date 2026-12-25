import { Plus, Server } from 'lucide-react';
import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import { formatDateTime } from '@/i18n/format';
import type { Locale } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import { listServers, requireStaffActor } from '@/modules/hdu/api';
import { buttonVariants } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { FilterBar } from '@/ui/components/FilterBar';
import { PageHeader } from '@/ui/components/PageHeader';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { Table, THead, Th, Tr, Td } from '@/ui/components/DataTable';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { settingsNav } from '../sections';
import { checkServerAction } from './actions';
import { directory, filtersFrom, resultOf, serverHref, SERVERS, VIEWS } from './directory';

export const generateMetadata = localizedTitle('agent.settings.servers.title');

export default async function ServersPage({ searchParams }: PageProps<'/[locale]/agent/settings/servers'>) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const t = await getTranslations('agent');
  const s = await getTranslations('agent.settings.servers');
  const search = await getTranslations('quickSearch');
  const locale = (await getLocale()) as Locale;
  const filters = filtersFrom(await searchParams);
  const [servers, nav] = await Promise.all([listServers(staff.actor), settingsNav('servers')]);
  const { rows, counts } = directory(servers, filters);
  const filtered = !!filters.find || filters.view !== 'all';
  return (
    <>
      <PageHeader title={s('title')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: t('settings.title'), href: '/agent/settings' }, { label: s('title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
        action={
          <Link href={serverHref(filters, 'new')} className={buttonVariants()}>
            <Plus aria-hidden className="size-4" />{s('add')}
          </Link>
        }
      />
      <SettingsLayout {...nav}>
        <FilterBar
          label={s('ui.search')}
          query={filters.find}
          submitLabel={s('ui.find')}
          keep={{ view: filters.view === 'all' ? '' : filters.view }}
          views={{
            label: s('ui.filters'),
            current: filters.view,
            items: VIEWS.map((view) => ({ key: view, href: serverHref({ ...filters, view }), label: s(`views.${view}`), count: counts[view], alert: view === 'fail' })),
          }}
          reset={filtered ? { href: SERVERS, label: s('ui.reset') } : null}
          result={filtered ? (rows.length ? s('ui.found', { count: rows.length }) : search('empty')) : ''}
        />
        {rows.length === 0 ? (
          <Card><EmptyState title={s(servers.length ? 'ui.notFound' : 'emptyTitle')} text={s(servers.length ? 'ui.tryAgain' : 'emptyText')} /></Card>
        ) : (
          <Card className="@container min-w-0 overflow-hidden">
            <Table className="block @4xl:table">
              <THead className="sr-only @4xl:not-sr-only @4xl:table-header-group">
                <tr>
                  {['ui.server', 'state', 'lastCheck', 'ui.actions'].map(key => <Th key={key} className="whitespace-normal">{s(key)}</Th>)}
                </tr>
              </THead>
              <tbody className="block @4xl:table-row-group">
                {rows.map(server => {
                  const href = serverHref(filters, server.code);
                  const result = resultOf(server);
                  return (
                    <Tr key={server.code} data-server-row={server.code} className="grid min-w-0 grid-cols-1 items-center gap-3 p-4 @md:grid-cols-2 @4xl:table-row [&>td]:h-auto">
                      <Td className="col-span-full min-w-0 p-0 @4xl:p-3">
                        <div className="flex min-w-0 items-start gap-3">
                          <span className="rounded-control bg-selected p-2 text-selected-foreground"><Server className="size-4" aria-hidden /></span>
                          <div className="flex min-w-0 flex-col items-start gap-1 wrap-anywhere">
                            <Link href={href} className="font-semibold text-link hover:underline">{server.name}</Link>
                            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                              <Link href={href} className="font-mono text-link hover:underline">{server.code}</Link>
                              {server.isDefault && <StatusLabel tone="blue" className="whitespace-normal">{s('isDefault')}</StatusLabel>}
                            </div>
                            <span className="text-xs text-secondary-foreground">{server.baseUrl}</span>
                          </div>
                        </div>
                      </Td>
                      <Td className="min-w-0 p-0 @4xl:p-3">
                        <span className="mb-1 block text-xs text-secondary-foreground @4xl:hidden">{s('state')}</span>
                        <StatusLabel tone={server.state === 'active' ? 'teal' : 'gray'}>{s(`states.${server.state}`)}</StatusLabel>
                      </Td>
                      <Td className="min-w-0 p-0 @4xl:p-3">
                        <span className="mb-1 block text-xs text-secondary-foreground @4xl:hidden">{s('lastCheck')}</span>
                        <StatusLabel className="whitespace-normal" tone={result === 'ok' ? 'green' : result === 'fail' ? 'danger' : 'gray'}>{s(`check.${result}`)}</StatusLabel>
                        {server.lastCheck && <span className="mt-1 block text-xs tabular-nums text-secondary-foreground">{formatDateTime(server.lastCheck.checkedOn, locale)}</span>}
                        {server.lastCheck?.issues[0] && <span className="mt-1 block max-w-xs text-xs text-destructive-on-bg">{s(`issues.${server.lastCheck.issues[0]}`)}</span>}
                      </Td>
                      <Td className="col-span-full min-w-0 p-0 @4xl:p-3">
                        <form action={checkServerAction}>
                          <input type="hidden" name="code" value={server.code} />
                          <input type="hidden" name="find" value={filters.find} />
                          <input type="hidden" name="view" value={filters.view} />
                          <SubmitButton size="small" variant="secondary" aria-label={s('checkButton') + ' ' + server.code}>{s('checkButton')}</SubmitButton>
                        </form>
                      </Td>
                    </Tr>
                  );
                })}
              </tbody>
            </Table>
          </Card>
        )}
      </SettingsLayout>
    </>
  );
}
