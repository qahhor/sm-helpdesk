import { RefreshCw, Send } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { getDates } from '@/i18n/dates';
import { listWebhookDeliveries, type WebhookEndpoint } from '@/modules/hdw/api';
import type { StaffContext } from '@/modules/hdu/api';
import { Card } from '@/ui/components/card';
import { ConfirmDialog } from '@/ui/components/ConfirmDialog';
import { Table, THead, Th, Tr, Td } from '@/ui/components/DataTable';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { TicketRef } from '@/ui/components/TicketRef';
import { buttonVariants } from '@/ui/components/button';
import { retryDeliveryAction, retryFailedAction, sendTestAction } from './actions';
import { deliveryPhase, FILTERS, href, type Selection } from './directory';

const REASONS = new Set(['timeout', 'unreachable', 'blocked_address', 'secret_unreadable', 'endpoint_disabled']);
const tones = { queued: 'blue', retry: 'orange', sent: 'green', failed: 'danger' } as const;
const wrap = 'h-auto min-h-control max-w-full whitespace-normal py-2';

export async function Deliveries({ staff, endpoint, selection, locale }: {
  staff: StaffContext; endpoint: WebhookEndpoint; selection: Selection; locale: string;
}) {
  const { endpointId, isEnabled } = endpoint;
  const { status, cursor, view, find } = selection;
  const [w, r, d, log] = await Promise.all([
    getTranslations('agent.settings.webhooks'), getTranslations('agent.settings.rules.events'), getDates(),
    listWebhookDeliveries(staff, { endpointId, cursor: cursor || null, status: status === 'all' ? null : status }),
  ]);
  const fields = { endpointId, find, view, status, cursor };
  const inputs = Object.entries(fields).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />);
  const reason = (code: string) => {
    const http = /^http_(\d{3})$/.exec(code);
    if (http) return w('deliveries.errors.http', { status: http[1] ?? '' });
    return w('deliveries.errors.' + (REASONS.has(code) ? code : 'unknown'));
  };
  const page = (next: string | null, filter = status) => href({ ...selection, status: filter, cursor: next ?? '' }, endpointId);
  return (
    <>
      <Card className="flex min-w-0 flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
          <h2 className="text-base font-semibold">{w('test.title')}</h2>
          <p className="text-sm text-secondary-foreground">{w(isEnabled ? 'test.text' : 'ui.disabled')}</p>
        </div>
        <form action={sendTestAction} className="min-w-0">
          <input type="hidden" name="endpointId" value={endpointId} />
          <input type="hidden" name="find" value={find} />
          <input type="hidden" name="view" value={view} />
          <SubmitButton className={wrap} disabled={!isEnabled}><Send aria-hidden className="size-4 shrink-0" />{w('test.send')}</SubmitButton>
        </form>
      </Card>
      <Card id="deliveries" className="@container flex min-w-0 flex-col overflow-hidden">
        <div className="flex flex-col gap-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold">{w('deliveries.title')}</h2>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <a href={'/' + locale + page(cursor)} className={buttonVariants({ variant: 'secondary', size: 'small', className: wrap })}>
                <RefreshCw className="size-4" aria-hidden />{w('ui.refresh')}
              </a>
              {isEnabled && (
                <div data-retry-failed="" className="min-w-0">
                  <ConfirmDialog action={retryFailedAction} fields={fields} tone="primary" triggerVariant="secondary" size="small" className={wrap}
                    labels={{ open: w('deliveries.retryFailed'), title: w('ui.batchTitle', { name: endpoint.name }), text: w('ui.batchText'),
                      confirm: w('deliveries.retry'), cancel: w('delete.cancel'), close: w('delete.close') }} />
                </div>
              )}
            </div>
          </div>
          <nav aria-label={w('deliveries.filterLabel')} className="flex flex-wrap gap-1" data-delivery-filter="">
            {FILTERS.map(key => (
              <Link key={key} href={page(null, key)} aria-current={key === status ? 'page' : undefined}
                className={'inline-flex min-h-control items-center rounded-control px-3 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring ' +
                  (key === status ? 'bg-selected font-semibold text-selected-foreground' : 'hover:bg-accent')}>
                {w('deliveries.filters.' + key)}
              </Link>
            ))}
          </nav>
        </div>
        {!log.items.length ? (
          <p className="border-t border-border p-4 text-sm text-secondary-foreground">{w(status === 'all' && !cursor ? 'deliveries.empty' : 'deliveries.emptyFiltered')}</p>
        ) : (
          <Table aria-label={w('deliveries.title')} className="block border-t border-border @3xl:table">
            <THead className="sr-only @3xl:not-sr-only @3xl:table-header-group">
              <tr>{['event', 'status', 'attempts', 'time', 'action'].map(key =>
                <Th key={key} className="whitespace-normal">{w('deliveries.columns.' + key)}</Th>)}</tr>
            </THead>
            <tbody className="block @3xl:table-row-group">
              {log.items.map(item => {
                const phase = deliveryPhase(item);
                const created = d.dateTime(item.createdOn);
                const waiting = item.status === 'queued';
                return (
                  <Tr key={item.deliveryId} data-delivery={item.kind} className="grid min-w-0 grid-cols-1 items-start gap-2 p-4 @md:grid-cols-2 @3xl:table-row [&>td]:h-auto">
                    <Td className="min-w-0 p-0 @3xl:p-3">
                      <div className="flex flex-col items-start gap-1 wrap-anywhere">
                        <span className="font-medium">{item.kind === 'test' ? w('deliveries.testEvent') : r.has(item.kind) ? r(item.kind) : item.kind}</span>
                        {item.ticketNumber !== null && <TicketRef number={item.ticketNumber} />}
                      </div>
                    </Td>
                    <Td className="min-w-0 p-0 @3xl:p-3">
                      <StatusLabel tone={tones[phase]} className="whitespace-normal">{w('deliveries.statuses.' + phase)}</StatusLabel>
                      {item.lastError && <span className="mt-1 block max-w-xs text-xs text-secondary-foreground">{reason(item.lastError)}</span>}
                    </Td>
                    <Td className="p-0 tabular-nums @3xl:p-3">
                      <span className="me-1 text-xs text-secondary-foreground @3xl:hidden">{w('deliveries.columns.attempts')}</span>{item.attempts}
                    </Td>
                    <Td className="min-w-0 p-0 text-xs tabular-nums @3xl:p-3">
                      <span className="block">{w(waiting ? 'ui.nextAttempt' : 'ui.resultTime', { time: d.dateTime(waiting ? item.nextAttemptOn : item.modifiedOn) })}</span>
                      <span className="mt-1 block text-secondary-foreground">{w('ui.created', { time: created })}</span>
                    </Td>
                    <Td className="empty:hidden min-w-0 p-0 @3xl:table-cell @3xl:p-3 @3xl:empty:table-cell">
                      {item.status === 'failed' && isEnabled && (
                        <form action={retryDeliveryAction}>
                          {inputs}
                          <input type="hidden" name="deliveryId" value={item.deliveryId} />
                          <SubmitButton variant="secondary" size="small" aria-label={w('deliveries.retryLabel', { time: created })} data-delivery-retry="">
                            {w('deliveries.retry')}
                          </SubmitButton>
                        </form>
                      )}
                    </Td>
                  </Tr>
                );
              })}
            </tbody>
          </Table>
        )}
        {(cursor || log.nextCursor) && <div className="flex flex-wrap gap-4 border-t border-border px-4 py-3 text-sm text-link">
          {cursor && <Link href={page(null)} className="hover:underline">{w('deliveries.first')}</Link>}
          {log.nextCursor && <Link href={page(log.nextCursor)} className="hover:underline">{w('deliveries.next')}</Link>}
        </div>}
        <details className="border-t border-border px-4 text-sm">
          <summary className="min-h-control cursor-pointer py-3 font-medium text-link">{w('ui.schedule')}</summary>
          <p className="pb-4 text-secondary-foreground">{w('deliveries.intro')}</p>
        </details>
      </Card>
    </>
  );
}
