import { localizedTitle } from '@/i18n/page-metadata';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { requireStaffActor } from '@/modules/hdu/api';
import { listWebhooks } from '@/modules/hdw/api';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { PageHeader } from '@/ui/components/PageHeader';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { settingsNav } from '../sections';
import { wholeListFooter } from '@/ui/components/list-footer';
import { Table, TableFrame, THead, Th, Tr, Td } from '@/ui/components/DataTable';

export const generateMetadata = localizedTitle('agent.settings.webhooks.title');

// "Вебхуки" (FR-AUTO-10, FR-ADM-11; план M8, задача 5): список разрешённых адресов. Портал вызывает только адреса
// из этого списка. Секрет подписи здесь не показывается никогда.

const DONE = new Set(['deleted']);
const ERRORS = new Set(['forbidden', 'stale_session', 'invalid_input', 'not_found']);

export default async function WebhooksSettingsPage({ searchParams }: { searchParams: Promise<{ done?: string; error?: string }> }) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const t = await getTranslations('agent');
  const w = await getTranslations('agent.settings.webhooks');
  const r = await getTranslations('agent.settings.rules');
  const { done, error } = await searchParams;
  const endpoints = await listWebhooks(staff);
  const d = await getDates();
  return (
    <>
      <PageHeader
        title={w('title')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: t('settings.title'), href: '/agent/settings' }, { label: w('title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
        action={
          <Link href="/agent/settings/webhooks/new" className={buttonVariants()}>
            {w('newWebhook')}
          </Link>
        }
      />
      <SettingsLayout {...await settingsNav('webhooks')}>
        {done && DONE.has(done) && <Alert tone="success">{w(`done.${done}`)}</Alert>}
        {error && ERRORS.has(error) && <Alert tone="danger">{w(`errors.${error}`)}</Alert>}
        <p className="text-secondary-foreground">{w('intro')}</p>
        {endpoints.length === 0 ? (
          <Card>
            <EmptyState title={w('emptyTitle')} text={w('emptyText')} />
          </Card>
        ) : (
          <TableFrame label={w('listLabel')} footer={await wholeListFooter(endpoints.length)}>
            <Table aria-label={w('listLabel')}>
              <THead>
                <tr>
                  {(['name', 'url', 'events', 'state'] as const).map((column) => (
                    <Th key={column}>
                      {w(`columns.${column}`)}
                    </Th>
                  ))}
                </tr>
              </THead>
              <tbody>
                {endpoints.map((endpoint) => (
                  <Tr key={endpoint.endpointId} data-webhook={endpoint.name}>
                    <th scope="row" className="h-row px-3 py-2 text-start align-middle font-normal">
                      <Link href={`/agent/settings/webhooks/${endpoint.endpointId}`} className="break-words font-semibold text-link underline-offset-2 hover:underline">
                        {endpoint.name}
                      </Link>
                    </th>
                    <td className="wrap-anywhere px-3 py-3">{endpoint.url}</td>
                    <Td>{endpoint.events.length === 0 ? w('eventsNone') : endpoint.events.map((event) => r(`events.${event}`)).join(', ')}</Td>
                    {/* Состояние приёмника (HDW1, Б3): "Не отвечает" и время последней доставки. Отдельной кнопки "Открыть" нет: название уже ссылка (Д2). */}
                    <Td>
                      <span className="flex flex-col items-start gap-1">
                        <span className="flex flex-wrap gap-1">
                          <StatusLabel tone={endpoint.isEnabled ? 'green' : 'gray'}>{w(endpoint.isEnabled ? 'states.enabled' : 'states.disabled')}</StatusLabel>
                          {endpoint.failing && (
                            <span title={w('failingNote')} data-webhook-failing>
                              <StatusLabel tone="danger">{w('failing')}</StatusLabel>
                            </span>
                          )}
                        </span>
                        <span className="text-xs text-muted-foreground">{endpoint.lastSentOn ? w('lastSent', { time: d.calendar(endpoint.lastSentOn) }) : w('neverSent')}</span>
                      </span>
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          </TableFrame>
        )}
      </SettingsLayout>
    </>
  );
}
