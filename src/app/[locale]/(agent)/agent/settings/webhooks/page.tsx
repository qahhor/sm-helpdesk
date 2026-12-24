import { Plus, Search, Webhook } from 'lucide-react';
import { localizedTitle } from '@/i18n/page-metadata';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { WebhookLink as Link } from './WebhookLink';
import { firstParam } from '@/lib/search-params';
import { requireStaffActor } from '@/modules/hdu/api';
import { listWebhooks } from '@/modules/hdw/api';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Input } from '@/ui/components/input';
import { PageHeader } from '@/ui/components/PageHeader';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { settingsNav } from '../sections';
import { wholeListFooter } from '@/ui/components/list-footer';
import { Table, TableFrame, THead, Th, Tr, Td } from '@/ui/components/DataTable';
import { directory, fromParams, href, VIEWS, WEBHOOKS } from './directory';

export const generateMetadata = localizedTitle('agent.settings.webhooks.title');

const ERRORS = new Set(['forbidden', 'stale_session', 'invalid_input', 'not_found']);

export default async function WebhooksSettingsPage({ searchParams }: PageProps<'/[locale]/agent/settings/webhooks'>) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const query = await searchParams;
  const selection = fromParams(query);
  const { find, view } = selection;
  const filtered = !!find || view !== 'all';
  const t = await getTranslations('agent');
  const w = await getTranslations('agent.settings.webhooks');
  const search = await getTranslations('quickSearch');
  const r = await getTranslations('agent.settings.rules.events');
  const error = firstParam(query.error);
  const deleted = firstParam(query.done) === 'deleted';
  const [endpoints, nav, d] = await Promise.all([listWebhooks(staff), settingsNav('webhooks'), getDates()]);
  const { rows, counts } = directory(endpoints, selection, event => r(event));
  return (
    <>
      <PageHeader title={w('title')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: t('settings.title'), href: '/agent/settings' }, { label: w('title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
        action={<Link href={href(selection, 'new')} className={buttonVariants()}><Plus className="size-4" aria-hidden />{w('newWebhook')}</Link>}
      />
      <SettingsLayout {...nav}>
        {(deleted || (error && ERRORS.has(error))) && (
          <div data-webhook-feedback="">
            <FocusNotice dropParams={['done', 'error']} className="scroll-mt-header">
              <Alert tone={deleted ? 'success' : 'danger'}>{deleted ? w('done.deleted') : w('errors.' + error)}</Alert>
            </FocusNotice>
          </div>
        )}
        <Card className="flex min-w-0 flex-col gap-3 p-4">
          <nav className="flex flex-wrap gap-1" aria-label={w('ui.views')}>
            {VIEWS.map(key => (
              <Link key={key} data-view={key} aria-current={view === key ? 'page' : undefined} href={href({ ...selection, view: key })}
                className={'inline-flex min-h-control items-center gap-2 rounded-control px-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring ' +
                  (view === key ? 'bg-selected font-semibold text-selected-foreground' : 'hover:bg-accent')}>
                {w('views.' + key)}
                <span className={key === 'failing' && counts.failing ? 'font-semibold text-destructive-on-bg' : 'tabular-nums'}>{counts[key]}</span>
              </Link>
            ))}
          </nav>
          <form key={find} role="search" method="get" data-webhook-search="" className="flex flex-wrap items-center gap-2">
            {view !== 'all' && <input type="hidden" name="view" value={view} />}
            <div className="relative min-w-0 flex-1 basis-56">
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input name="find" type="search" id="list-q" defaultValue={find} maxLength={100} autoComplete="off" data-live-search=""
                className="ps-10" aria-label={w('ui.search')} placeholder={w('ui.search')} />
            </div>
            <SubmitButton variant="secondary" className="h-field grow tablet:grow-0">{w('ui.find')}</SubmitButton>
            {filtered && <>
              <Link className={buttonVariants({ variant: 'ghost' })} href={WEBHOOKS} resetSearch>{w('ui.reset')}</Link>
              <span role="status" className="text-sm text-secondary-foreground">{rows.length ? search('count') + ' ' + rows.length : search('empty')}</span>
            </>}
          </form>
        </Card>
        {!rows.length ? (
          <Card><EmptyState title={w(endpoints.length ? 'ui.empty' : 'emptyTitle')} text={w(endpoints.length ? 'ui.emptyText' : 'emptyText')} /></Card>
        ) : (
          <TableFrame label={w('listLabel')} footer={await wholeListFooter(rows.length)} className="@container">
            <Table aria-label={w('listLabel')} className="block @3xl:table">
              <THead className="sr-only @3xl:not-sr-only @3xl:table-header-group">
                <tr>{['ui.endpoint', 'columns.events', 'ui.last', 'ui.actions'].map(key => <Th key={key} className="whitespace-normal">{w(key)}</Th>)}</tr>
              </THead>
              <tbody className="block @3xl:table-row-group">
                {rows.map(endpoint => {
                  const id = endpoint.endpointId;
                  const log = href({ ...selection, tab: 'log', status: 'all', cursor: '' }, id);
                  return (
                    <Tr key={id} data-webhook={endpoint.name} className="grid grid-cols-1 items-start gap-3 p-4 @md:grid-cols-2 @3xl:table-row [&>td]:h-auto">
                      <Td className="col-span-full min-w-0 p-0 @3xl:w-1/3 @3xl:p-3">
                        <div className="flex min-w-0 items-start gap-2">
                          <span className="shrink-0 rounded-control bg-selected p-2 text-selected-foreground"><Webhook className="size-4" aria-hidden /></span>
                          <div className="flex min-w-0 flex-col items-start gap-1 wrap-anywhere">
                            <Link href={log} className="font-semibold text-link hover:underline">{endpoint.name}</Link>
                            <span className="text-xs text-secondary-foreground">{endpoint.url}</span>
                            <StatusLabel tone={endpoint.isEnabled ? 'teal' : 'gray'}>{w(endpoint.isEnabled ? 'states.enabled' : 'states.disabled')}</StatusLabel>
                          </div>
                        </div>
                      </Td>
                      <Td className="min-w-0 p-0 @3xl:max-w-xs @3xl:p-3">
                        <span className="mb-1 block text-xs text-secondary-foreground @3xl:hidden">{w('columns.events')}</span>
                        {!endpoint.events.length ? <span className="text-secondary-foreground">{w('eventsNone')}</span> :
                          <div className="flex flex-wrap gap-1">
                            {endpoint.events.map(event => <span key={event} className="rounded-control bg-card-soft px-2 py-1 text-xs wrap-anywhere">{r(event)}</span>)}
                          </div>}
                      </Td>
                      <Td className="min-w-0 p-0 @3xl:p-3">
                        <span className="mb-1 block text-xs text-secondary-foreground @3xl:hidden">{w('ui.last')}</span>
                        {endpoint.failing ? (
                          <span data-webhook-failing=""><StatusLabel tone="danger">{w('failing')}</StatusLabel></span>
                        ) : <StatusLabel className="whitespace-normal" tone={endpoint.lastSentOn ? 'green' : 'gray'}>
                          {endpoint.lastSentOn ? w('deliveries.statuses.sent') : w('ui.noSuccess')}
                        </StatusLabel>}
                        {endpoint.lastSentOn && <span className="mt-1 block text-xs text-secondary-foreground">{w('lastSent', { time: d.calendar(endpoint.lastSentOn) })}</span>}
                      </Td>
                      <Td className="col-span-full min-w-0 p-0 @3xl:p-3">
                        <div className="flex flex-wrap items-start gap-1 @3xl:flex-col">
                          <Link href={log} className={buttonVariants({ variant: 'secondary', size: 'small' })}>{w('tabs.log')}</Link>
                          <Link href={href({ ...selection, tab: 'settings' }, id)} className={buttonVariants({ variant: 'ghost', size: 'small' })}>{w('tabs.settings')}</Link>
                        </div>
                      </Td>
                    </Tr>
                  );
                })}
              </tbody>
            </Table>
          </TableFrame>
        )}
        <details className="rounded-card border border-border bg-card px-4 text-sm">
          <summary className="min-h-control cursor-pointer py-3 font-medium text-link">{w('ui.payload')}</summary>
          <p className="pb-4 text-secondary-foreground">{w('intro')}</p>
        </details>
      </SettingsLayout>
    </>
  );
}
