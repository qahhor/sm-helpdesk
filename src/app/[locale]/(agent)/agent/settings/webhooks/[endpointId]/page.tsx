import { localizedTitle } from '@/i18n/page-metadata';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { firstParam } from '@/lib/search-params';
import { requireStaffActor } from '@/modules/hdu/api';
import { readWebhook, webhookRuleNames } from '@/modules/hdw/api';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { Card, CardContent } from '@/ui/components/card';
import { ConfirmDialog } from '@/ui/components/ConfirmDialog';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { PageHeader } from '@/ui/components/PageHeader';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { settingsNav } from '../../sections';
import { deleteWebhookAction } from '../actions';
import { Deliveries } from '../Deliveries';
import { fromParams, href, TABS } from '../directory';
import { secretLabels, webhookFormProps } from '../form-labels';
import { RotateSecret } from '../RotateSecret';
import { WebhookForm } from '../WebhookForm';

export const generateMetadata = localizedTitle('agent.settings.webhooks.form.editTitle');

const DONE = new Set(['saved', 'tested', 'retried', 'retriedMany', 'retriedNone']);
const ERRORS = new Set(['forbidden', 'stale_session', 'invalid_input', 'invalid_url', 'not_found', 'endpoint_disabled', 'not_retryable']);

export default async function WebhookPage({ params, searchParams }: PageProps<'/[locale]/agent/settings/webhooks/[endpointId]'>) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const { endpointId } = await params;
  const endpoint = await readWebhook(staff, endpointId);
  if (!endpoint) notFound();
  const query = await searchParams;
  const selection = fromParams(query);
  const { tab, find, view } = selection;
  const done = firstParam(query.done);
  const error = firstParam(query.error);
  const count = firstParam(query.count);
  const [t, w, d, locale, nav, callers] = await Promise.all([
    getTranslations('agent'), getTranslations('agent.settings.webhooks'), getDates(), getLocale(),
    settingsNav('webhooks'), tab === 'log' ? [] : webhookRuleNames(staff, endpointId),
  ]);
  const reauthHref = '/' + locale + '/staff/login?reauth=1&next=' + encodeURIComponent('/' + locale + href(selection, endpointId));
  const failure = error && ERRORS.has(error);
  const rules = callers.map(name => w('delete.ruleName', { name })).join(', ');
  const dependencies = (
    <p data-hook-callers="" className="min-w-0 text-sm text-secondary-foreground wrap-anywhere">
      <span className="mb-1 block font-semibold text-foreground">{w('ui.dependencies')}</span>{rules || w('ui.noRules')}
    </p>
  );
  return (
    <>
      <PageHeader
        title={endpoint.name}
        breadcrumbs={[
          { label: t('home.title'), href: '/agent' }, { label: t('settings.title'), href: '/agent/settings' },
          { label: w('title'), href: href(selection) }, { label: endpoint.name },
        ]}
        breadcrumbsLabel={t('breadcrumbs')}
        action={<Link data-back-hooks="" href={href(selection)} className={buttonVariants({ variant: 'secondary' })}>{w('ui.back')}</Link>}
        meta={<>
          <StatusLabel tone={endpoint.isEnabled ? 'teal' : 'gray'}>{w(endpoint.isEnabled ? 'states.enabled' : 'states.disabled')}</StatusLabel>
          {endpoint.failing && <span data-webhook-failing=""><StatusLabel tone="danger">{w('failing')}</StatusLabel></span>}
          <span className="min-w-0 wrap-anywhere">{endpoint.url}</span>
        </>}
      />
      <SettingsLayout {...nav}>
        <nav aria-label={w('ui.sections')} className="flex min-w-0 flex-wrap gap-1 border-b border-border">
          {TABS.map(key => (
            <Link key={key} data-tab={key} href={href({ ...selection, tab: key }, endpointId)} aria-current={key === tab ? 'page' : undefined}
              className={'inline-flex min-h-control items-center border-b-2 px-2 text-caption font-medium focus-visible:ring-2 focus-visible:ring-ring tablet:px-3 tablet:text-sm ' +
                (key === tab ? 'rounded-t-control border-primary bg-selected font-semibold text-selected-foreground' : 'border-transparent hover:bg-accent')}>
              {w('tabs.' + key)}
            </Link>
          ))}
        </nav>
        {(failure || (done && DONE.has(done))) && (
          <div data-webhook-feedback="">
            <FocusNotice dropParams={['error', 'done', 'count']} className="scroll-mt-header">
              <Alert tone={failure ? 'danger' : done === 'saved' ? 'success' : 'info'}>
                {failure ? w('errors.' + error) : w('done.' + done)}
                {!failure && done === 'retriedMany' && count && /^[1-9]\d{0,9}$/.test(count) && ' ' + w('ui.queued', { count: Number(count) })}
                {error === 'stale_session' && <a href={reauthHref} className="ms-1 font-semibold underline">{w('reauth')}</a>}
              </Alert>
            </FocusNotice>
          </div>
        )}
        {tab === 'log' && <>
          {endpoint.failing && <Alert tone="danger" live={false}>{w('failingNote')}</Alert>}
          <div className="flex flex-wrap justify-between gap-2 text-sm text-secondary-foreground">
            <span>{endpoint.events.length ? w('ui.subscriptions', { count: endpoint.events.length }) : w('eventsNone')}</span>
            <span>{endpoint.lastSentOn ? w('lastSent', { time: d.dateTime(endpoint.lastSentOn) }) : w('ui.noSuccess')}</span>
          </div>
          <Deliveries staff={staff} endpoint={endpoint} selection={selection} locale={locale} />
        </>}
        {tab === 'settings' && (
          <Card>
            <CardContent className="flex min-w-0 flex-col gap-4 pt-4">
              <WebhookForm key={endpoint.modifiedOn.toISOString()} endpointId={endpointId} selection={selection} locale={locale}
                defaults={{ name: endpoint.name, url: endpoint.url, events: endpoint.events, isEnabled: endpoint.isEnabled }}
                {...await webhookFormProps('edit')} reauthHref={reauthHref} />
              {dependencies}
              <details className="border-t border-border pt-2 text-sm">
                <summary className="min-h-control cursor-pointer py-2 font-medium text-link">{w('ui.payload')}</summary>
                <p className="text-secondary-foreground">{w('intro')}</p>
              </details>
            </CardContent>
          </Card>
        )}
        {tab === 'security' && <>
          <Card className="flex min-w-0 flex-col gap-3 p-4">
            <h2 className="text-base font-semibold">{w('secret.title')}</h2>
            <RotateSecret endpointId={endpointId} reauthHref={reauthHref}
              labels={{
                open: w('rotate.open'), title: w('rotate.title', { name: endpoint.name }), text: w('rotate.text'),
                confirm: w('rotate.confirm'), cancel: w('rotate.cancel'), close: w('rotate.close'),
                reauth: w('reauth'), set: w('secret.set'), secret: await secretLabels(),
              }} />
            <details className="min-w-0 border-t border-border text-sm">
              <summary className="min-h-control cursor-pointer py-3 font-medium text-link">{w('secret.howTitle')}</summary>
              <p className="text-secondary-foreground wrap-anywhere">{w('secret.how')}</p>
            </details>
          </Card>
          <Card className="flex min-w-0 flex-col items-start gap-3 p-4">
            <h2 className="text-base font-semibold">{w('ui.removal')}</h2>
            <p className="text-sm text-secondary-foreground">{w('delete.text')}</p>
            {dependencies}
            <ConfirmDialog action={deleteWebhookAction} fields={{ endpointId, find, view, tab }}
              labels={{
                open: w('delete.open'), title: w('delete.title', { name: endpoint.name }),
                text: rules ? w('delete.text') + ' ' + w('delete.rules', { rules }) : w('delete.text'),
                confirm: w('delete.confirm'), cancel: w('delete.cancel'), close: w('delete.close'),
              }} />
          </Card>
        </>}
      </SettingsLayout>
    </>
  );
}
