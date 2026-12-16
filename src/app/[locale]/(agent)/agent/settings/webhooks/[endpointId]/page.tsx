import { localizedTitle } from '@/i18n/page-metadata';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { firstParam } from '@/lib/search-params';
import { requireStaffActor } from '@/modules/hdu/api';
import { type DeliveryRecord, listWebhookDeliveries, readWebhook, webhookRuleNames } from '@/modules/hdw/api';
import { Alert } from '@/ui/components/alert';

import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { PageHeader } from '@/ui/components/PageHeader';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { settingsNav } from '../../sections';
import { ConfirmDialog } from '@/ui/components/ConfirmDialog';
import { deleteWebhookAction, retryDeliveryAction, retryFailedAction, sendTestAction } from '../actions';
import { secretLabels, webhookFormProps } from '../form-labels';
import { RotateSecret } from '../RotateSecret';
import { WebhookForm } from '../WebhookForm';
import { TicketRef } from '@/ui/components/TicketRef';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Table, TableFrame, THead, Th, Tr, Td } from '@/ui/components/DataTable';
import { buttonVariants } from '@/ui/components/button';

export const generateMetadata = localizedTitle('agent.settings.webhooks.form.editTitle');

// Адрес вебхука (FR-AUTO-10, FR-ADM-11; план M8, задача 5): правка, смена секрета, проверочная отправка и журнал
// доставок. Секрет на страницу не выводится: только сразу после смены, из ответа на действие.

const DONE = new Set(['saved', 'tested', 'retried', 'retriedMany', 'retriedNone']);
/** Отбор журнала по состоянию (HDW1, У7): все, ждут, не доставлены, доставлены. */
const FILTERS = ['all', 'queued', 'failed', 'sent'] as const;
type Filter = (typeof FILTERS)[number];
const ERRORS = new Set(['forbidden', 'stale_session', 'invalid_input', 'invalid_url', 'not_found', 'endpoint_disabled', 'not_retryable']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const KNOWN_REASONS = new Set(['timeout', 'unreachable', 'blocked_address', 'secret_unreadable', 'endpoint_disabled']);

export default async function WebhookPage({ params, searchParams }: PageProps<'/[locale]/agent/settings/webhooks/[endpointId]'>) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const { endpointId } = await params;
  const endpoint = await readWebhook(staff, endpointId);
  if (!endpoint) notFound();
  const query = await searchParams;
  const done = firstParam(query.done);
  const error = firstParam(query.error);
  const cursorParam = firstParam(query.cursor);
  const cursor = cursorParam && UUID.test(cursorParam) ? cursorParam : null;
  const filterParam = firstParam(query.status);
  const filter: Filter = FILTERS.find((item) => item === filterParam) ?? 'all';
  const t = await getTranslations('agent');
  const w = await getTranslations('agent.settings.webhooks');
  const r = await getTranslations('agent.settings.rules');
  const d = await getDates();
  const locale = await getLocale();
  const here = `/agent/settings/webhooks/${endpoint.endpointId}`;
  const reauthHref = `/${locale}/staff/login?reauth=1&next=${encodeURIComponent(`/${locale}${here}`)}`;
  const [{ labels, events }, log, secret, callers] = await Promise.all([
    webhookFormProps('edit'),
    listWebhookDeliveries(staff, { endpointId: endpoint.endpointId, cursor, status: filter === 'all' ? null : filter }),
    secretLabels(),
    webhookRuleNames(staff, endpoint.endpointId),
  ]);
  /** Адрес журнала с отбором и курсором: отбор переживает листание. */
  const logHref = (next: { filter?: Filter; cursor?: string | null }) => {
    const params = new URLSearchParams();
    const f = next.filter ?? filter;
    if (f !== 'all') params.set('status', f);
    if (next.cursor) params.set('cursor', next.cursor);
    const search = params.toString();
    return `${here}${search ? `?${search}` : ''}#deliveries`;
  };
  const time = (value: Date) => d.dateTime(value);
  /** Причина неудачи словами: код ответа или известный код, иначе общий текст. Тела ответа приёмника портал не хранит. */
  const reason = (code: string | null): string => {
    if (code === null) return '';
    const http = /^http_(\d{3})$/.exec(code);
    if (http) return w('deliveries.errors.http', { status: http[1] ?? '' });
    return w(`deliveries.errors.${KNOWN_REASONS.has(code) ? code : 'unknown'}`);
  };
  const status = (item: DeliveryRecord) => (item.status === 'queued' && item.attempts > 0 ? 'retry' : item.status);
  const tones = { queued: 'gray', retry: 'orange', sent: 'green', failed: 'danger' } as const;
  return (
    <>
      <PageHeader
        title={endpoint.name}
        breadcrumbs={[
          { label: t('home.title'), href: '/agent' },
          { label: t('settings.title'), href: '/agent/settings' },
          { label: w('title'), href: '/agent/settings/webhooks' },
          { label: endpoint.name },
        ]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <SettingsLayout {...await settingsNav('webhooks')}>
        {done && DONE.has(done) && <Alert tone="success">{w(`done.${done}`)}</Alert>}
        {error && ERRORS.has(error) && (
          <Alert tone="danger">
            {w(`errors.${error}`)}
            {error === 'stale_session' && (
              <>
                {' '}
                <a href={reauthHref} className="font-semibold underline">
                  {w('reauth')}
                </a>
              </>
            )}
          </Alert>
        )}
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold">{w('form.editTitle')}</h2>
            <span className="flex flex-wrap items-center gap-1">
              <StatusLabel tone={endpoint.isEnabled ? 'green' : 'gray'}>{w(endpoint.isEnabled ? 'states.enabled' : 'states.disabled')}</StatusLabel>
              {endpoint.failing && (
                <span title={w('failingNote')} data-webhook-failing>
                  <StatusLabel tone="danger">{w('failing')}</StatusLabel>
                </span>
              )}
            </span>
          </CardHeader>
          <CardContent>
            {/* Ключ по времени изменения: после сохранения форма берёт сохранённые значения заново. */}
            <WebhookForm
              key={endpoint.modifiedOn.toISOString()}
              endpointId={endpoint.endpointId}
              defaults={{ name: endpoint.name, url: endpoint.url, events: endpoint.events, isEnabled: endpoint.isEnabled }}
              events={events}
              labels={labels}
              reauthHref={reauthHref}
              endpointHref={`/${locale}/agent/settings/webhooks`}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <h2 className="text-base font-semibold">{w('secret.title')}</h2>
          </CardHeader>
          <CardContent>
            <RotateSecret
              endpointId={endpoint.endpointId}
              reauthHref={reauthHref}
              labels={{
                open: w('rotate.open'),
                title: w('rotate.title', { name: endpoint.name }),
                text: w('rotate.text'),
                confirm: w('rotate.confirm'),
                cancel: w('rotate.cancel'),
                close: w('rotate.close'),
                reauth: w('reauth'),
                set: w('secret.set'),
                secret,
              }}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <h2 className="text-base font-semibold">{w('test.title')}</h2>
          </CardHeader>
          <CardContent className="flex flex-col items-start gap-3">
            <p className="text-sm text-secondary-foreground">{w('test.text')}</p>
            <form action={sendTestAction}>
              <input type="hidden" name="endpointId" value={endpoint.endpointId} />
              <SubmitButton variant="secondary" disabled={!endpoint.isEnabled}>
                {w('test.send')}
              </SubmitButton>
            </form>
          </CardContent>
        </Card>

        <Card id="deliveries">
          <CardContent className="flex flex-col gap-3 pt-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <h2 className="text-lg font-semibold">{w('deliveries.title')}</h2>
              {/* Повтор пачкой (HDW1, У7): неуспешные доставки последних суток, по одной попытке каждой (решение 0528). */}
              {endpoint.isEnabled && (
                <form action={retryFailedAction} className="flex flex-col items-end gap-1">
                  <input type="hidden" name="endpointId" value={endpoint.endpointId} />
                  <SubmitButton variant="secondary" size="small" aria-describedby="retry-failed-hint" data-retry-failed>
                    {w('deliveries.retryFailed')}
                  </SubmitButton>
                  <span id="retry-failed-hint" className="sr-only">
                    {w('deliveries.retryFailedHint')}
                  </span>
                </form>
              )}
            </div>
            <p className="text-sm text-secondary-foreground">{w('deliveries.intro')}</p>
            <nav aria-label={w('deliveries.filterLabel')} className="flex flex-wrap gap-2" data-delivery-filter>
              {FILTERS.map((item) => (
                <Link
                  key={item}
                  href={logHref({ filter: item, cursor: null })}
                  aria-current={item === filter ? 'page' : undefined}
                  className={buttonVariants({ variant: item === filter ? 'primary' : 'secondary', size: 'small' })}
                >
                  {w(`deliveries.filters.${item}`)}
                </Link>
              ))}
            </nav>
            {log.items.length === 0 ? (
              <p className="text-sm text-muted-foreground">{w(filter === 'all' ? 'deliveries.empty' : 'deliveries.emptyFiltered')}</p>
            ) : (
              <TableFrame label={w('deliveries.title')}>
                <Table aria-label={w('deliveries.title')}>
                  <THead>
                    <tr>
                      {(['event', 'ticket', 'status', 'attempts', 'error', 'time', 'action'] as const).map((column) => (
                        <Th key={column}>{w(`deliveries.columns.${column}`)}</Th>
                      ))}
                    </tr>
                  </THead>
                  <tbody>
                    {log.items.map((item) => (
                      <Tr key={item.deliveryId} data-delivery={item.kind}>
                        <Td>{item.kind === 'test' ? w('deliveries.testEvent') : r.has(`events.${item.kind}`) ? r(`events.${item.kind}`) : item.kind}</Td>
                        <Td className="whitespace-nowrap">{item.ticketNumber === null ? w('deliveries.noTicket') : <TicketRef number={item.ticketNumber} />}</Td>
                        <Td>
                          <StatusLabel tone={tones[status(item)]}>{w(`deliveries.statuses.${status(item)}`)}</StatusLabel>
                        </Td>
                        <Td className="tabular-nums">{item.attempts}</Td>
                        <Td>{reason(item.lastError)}</Td>
                        <Td className="whitespace-nowrap">{time(item.createdOn)}</Td>
                        <Td>
                          {/* Повтор вручную недоставленного запроса (GAP1, А8, решение 0528): одна попытка тем же телом. */}
                          {item.status === 'failed' && endpoint.isEnabled && (
                            <form action={retryDeliveryAction}>
                              <input type="hidden" name="endpointId" value={endpoint.endpointId} />
                              <input type="hidden" name="deliveryId" value={item.deliveryId} />
                              <SubmitButton variant="secondary" size="small" aria-label={w('deliveries.retryLabel', { time: time(item.createdOn) })} data-delivery-retry="">
                                {w('deliveries.retry')}
                              </SubmitButton>
                            </form>
                          )}
                        </Td>
                      </Tr>
                    ))}
                  </tbody>
                </Table>
              </TableFrame>
            )}
            <div className="flex flex-wrap gap-4">
              {cursor && (
                <Link href={logHref({ cursor: null })} className="text-sm text-link underline-offset-2 hover:underline">
                  {w('deliveries.first')}
                </Link>
              )}
              {log.nextCursor && (
                <Link href={logHref({ cursor: log.nextCursor })} className="text-sm text-link underline-offset-2 hover:underline">
                  {w('deliveries.next')}
                </Link>
              )}
            </div>
          </CardContent>
        </Card>

        <ConfirmDialog
          action={deleteWebhookAction}
          fields={{ endpointId: endpoint.endpointId }}
          // Правила, которые вызывают адрес, названы в тексте подтверждения (HDW1, Б4).
          labels={{
            open: w('delete.open'),
            title: w('delete.title', { name: endpoint.name }),
            text: callers.length > 0 ? `${w('delete.text')} ${w('delete.rules', { rules: callers.map((name) => w('delete.ruleName', { name })).join(', ') })}` : w('delete.text'),
            confirm: w('delete.confirm'),
            cancel: w('delete.cancel'),
            close: w('delete.close'),
          }}
        />
      </SettingsLayout>
    </>
  );
}
