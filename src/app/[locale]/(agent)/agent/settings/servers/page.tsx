import { Plus, Search, Server } from 'lucide-react';
import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import { formatDateTime } from '@/i18n/format';
import type { Locale } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import { listServers, requireStaffActor } from '@/modules/hdu/api';
import { buttonVariants } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { PageHeader } from '@/ui/components/PageHeader';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { Table, THead, Th, Tr, Td } from '@/ui/components/DataTable';
import { Input } from '@/ui/components/input';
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
        <Card className="flex min-w-0 flex-col gap-3 p-4">
          <nav className="flex flex-wrap gap-1" aria-label={s('ui.filters')}>
            {VIEWS.map(view => (
              <Link key={view} data-view={view} aria-current={view === filters.view ? 'page' : undefined} href={serverHref({ ...filters, view })}
                className={'inline-flex min-h-control items-center gap-2 rounded-control px-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring ' +
                  (view === filters.view ? 'bg-selected font-semibold text-selected-foreground' : 'hover:bg-accent')}>
                {s(`views.${view}`)}
                <span className={view === 'fail' && counts.fail ? 'font-semibold text-destructive-on-bg' : 'tabular-nums'}>{counts[view]}</span>
              </Link>
            ))}
          </nav>
          <form key={filters.find} method="get" role="search" className="flex flex-wrap items-center gap-2" data-server-search="">
            {filters.view !== 'all' && <input type="hidden" name="view" value={filters.view} />}
            <div className="relative min-w-0 flex-1 basis-52 tablet:basis-64">
              <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input id="list-q" type="search" name="find" autoComplete="off" className="ps-10" defaultValue={filters.find}
                aria-label={s('ui.search')} placeholder={s('ui.search')} maxLength={100} data-live-search="" />
            </div>
            <SubmitButton variant="secondary" className="h-field grow tablet:grow-0">{s('ui.find')}</SubmitButton>
            {filtered && <Link href={SERVERS} className={buttonVariants({ variant: 'ghost' })}>{s('ui.reset')}</Link>}
            {filtered && <span role="status" className="text-sm text-secondary-foreground">{rows.length ? s('ui.found', { count: rows.length }) : search('empty')}</span>}
          </form>
        </Card>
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
