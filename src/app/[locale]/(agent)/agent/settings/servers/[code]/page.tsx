import { localizedTitle } from '@/i18n/page-metadata';
import { Link } from '@/i18n/navigation';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { buttonVariants } from '@/ui/components/button';
import { CopyButton } from '@/ui/components/copy-button';
import { filtersFrom, resultOf, serverHref, serverTab, TABS } from '../directory';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { formatDateTime } from '@/i18n/format';
import type { Locale } from '@/i18n/locales';
import { getServer, requireStaffActor, serverCallbackUrl, widgetSnippet } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { ConfirmDialog } from '@/ui/components/ConfirmDialog';
import { PageHeader } from '@/ui/components/PageHeader';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { settingsNav } from '../../sections';
import { checkServerAction, disableServerAction, enableServerAction } from '../actions';
import { pushFormLabels, serverFormLabels, widgetFormLabels } from '../form-labels';
import { PushForm } from '../PushForm';
import { ServerForm } from '../ServerForm';
import { WidgetForm } from '../WidgetForm';
import { firstParam } from '@/lib/search-params';

export const generateMetadata = localizedTitle('agent.settings.servers.title');

const ERRORS = new Set(['invalid_input', 'server_taken', 'stale_session', 'forbidden', 'not_found']);
const DONE = new Set(['added', 'saved', 'disabled', 'enabled']);

// Карточка сервера Smartup (FR-ADM-01): сведения, адрес возврата, проверка связи, изменение, отключение.
// Секрет на страницу не выводится никогда: только пометка, что он задан.
export default async function ServerPage({ params, searchParams }: PageProps<'/[locale]/agent/settings/servers/[code]'>) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const { code } = await params;
  const server = await getServer(staff.actor, code);
  if (!server) notFound();
  const query = await searchParams;
  const locale = (await getLocale()) as Locale;
  const t = await getTranslations('agent');
  const ts = await getTranslations('agent.settings.servers');
  const close = (await getTranslations('common'))('close');
  const error = firstParam(query.error);
  const done = firstParam(query.done);
  const filters = filtersFrom(query);
  const tab = serverTab(firstParam(query.tab));
  const here = '/' + locale + serverHref(filters, server.code, tab);
  const reauthHref = `/${locale}/staff/login?reauth=1&next=${encodeURIComponent(here)}`;
  const endpoints = server.endpoints ?? { authorization: '', token: '', userinfo: '', jwks: '' };
  const callback = serverCallbackUrl(server.code);
  const check = resultOf(server);
  const active = server.state === 'active';
  const fields = { code: server.code, ...filters };
  const hidden = Object.entries(fields).map(([key, value]) => <input key={key} type="hidden" name={key} value={value} />);
  const snippet = tab === 'widget' ? widgetSnippet(server.widget.embedKey) : '';
  const result = done === 'checked' ? (server.lastCheck?.ok ? ts('checkOk') : ts('checkFailed')) :
    done && DONE.has(done) ? ts(`done.${done}`) : null;
  return (
    <>
      <PageHeader
        title={server.name}
        breadcrumbs={[
          { label: t('home.title'), href: '/agent' },
          { label: t('settings.title'), href: '/agent/settings' },
          { label: ts('title'), href: serverHref(filters) },
          { label: server.code },
        ]}
        breadcrumbsLabel={t('breadcrumbs')}
        action={<Link data-back-servers="" href={serverHref(filters)} className={buttonVariants({ variant: 'secondary' })}>{ts('ui.back')}</Link>}
        meta={<>
          <span className="font-mono wrap-anywhere">{server.code}</span>
          <StatusLabel tone={active ? 'teal' : 'gray'}>{ts(`states.${server.state}`)}</StatusLabel>
          {server.isDefault && <StatusLabel tone="blue">{ts('isDefault')}</StatusLabel>}
          <span className="min-w-0 wrap-anywhere">{server.baseUrl}</span>
        </>}
      />
      <SettingsLayout {...await settingsNav('servers')}>
        <nav className="flex min-w-0 flex-wrap gap-1 border-b border-border" aria-label={ts('ui.sections')}>
          {TABS.map(key => (
            <Link key={key} data-tab={key} href={serverHref(filters, server.code, key)} aria-current={key === tab ? 'page' : undefined}
              className={'inline-flex min-h-control items-center border-b-2 px-2 text-caption font-medium focus-visible:ring-2 focus-visible:ring-ring tablet:px-3 tablet:text-sm ' +
                (key === tab ? 'rounded-t-control border-primary bg-selected font-semibold text-selected-foreground' : 'border-transparent text-secondary-foreground hover:bg-accent')}>
              {ts(`tabs.${key}`)}
            </Link>
          ))}
        </nav>
        {(result || (error && ERRORS.has(error))) && (
          <div data-server-feedback="">
            <FocusNotice dropParams={['done', 'error']} className="scroll-mt-header">
              <Alert tone={error || (done === 'checked' && !server.lastCheck?.ok) ? 'danger' : 'success'}>
                {error && ERRORS.has(error) ? ts(`errors.${error}`) : result}
                {error === 'stale_session' && <a href={reauthHref} className="ms-1 font-semibold underline">{ts('reauth')}</a>}
              </Alert>
            </FocusNotice>
          </div>
        )}
        {!active && tab !== 'access' && <Alert live={false}>{ts('ui.disabled')}</Alert>}
        {tab === 'login' && (
          <>
            <Card className="flex min-w-0 flex-col gap-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 flex-1 basis-64 flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-semibold">{ts('checkTitle')}</h2>
                    <StatusLabel tone={check === 'ok' ? 'green' : check === 'fail' ? 'danger' : 'gray'}>{ts(`check.${check}`)}</StatusLabel>
                    {server.lastCheck && <span className="text-xs tabular-nums text-secondary-foreground">{formatDateTime(server.lastCheck.checkedOn, locale)}</span>}
                  </div>
                  <p className="text-sm text-secondary-foreground">{ts(server.endpoints ? 'ui.keysCheck' : 'ui.discoveryCheck')}</p>
                </div>
                <form action={checkServerAction}>
                  {hidden}
                  <SubmitButton variant="secondary">{ts('checkButton')}</SubmitButton>
                </form>
              </div>
              {server.lastCheck && !server.lastCheck.ok && (
                <ul data-server-issues="" className="list-disc space-y-1 rounded-control bg-destructive-bg py-3 pe-3 ps-7 text-sm text-destructive-on-bg">
                  {server.lastCheck.issues.map(issue => <li key={issue}>{ts(`issues.${issue}`)}</li>)}
                </ul>
              )}
              <div className="flex min-w-0 flex-col gap-1 border-t border-border pt-3 text-sm">
                <h3 className="font-semibold">{ts('callback')}</h3>
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 rounded-control bg-card-soft px-2 py-1">
                  <code data-callback="" className="min-w-0 wrap-anywhere">{callback}</code>
                  <CopyButton text={callback} label={ts('ui.copyReturn')} copiedLabel={ts('ui.copied')} />
                </div>
                <p className="text-xs text-secondary-foreground">{ts('callbackHint')}</p>
              </div>
            </Card>
            <Card>
              <CardHeader className="flex-row flex-wrap items-center justify-between">
                <h2 className="text-base font-semibold">{ts('formTitle')}</h2>
                <StatusLabel tone="gray">{ts('secretSet')}</StatusLabel>
              </CardHeader>
              <CardContent>
                <ServerForm mode="edit" filters={filters} defaults={{
                  code: server.code, name: server.name, baseUrl: server.baseUrl, issuer: server.issuer, clientId: server.clientId,
                  isDefault: server.isDefault ? 'on' : '',
                  roleMap: Object.entries(server.roleMap).map(([role, portalRole]) => `${role} = ${portalRole}`).join('\n'),
                  ...endpoints,
                }} labels={await serverFormLabels('edit')} reauthHref={reauthHref} />
              </CardContent>
            </Card>
          </>
        )}
        {tab === 'widget' && (
          <>
            <Card className="flex min-w-0 flex-col gap-3 p-4">
              <h2 className="text-base font-semibold">{ts('widget.title')}</h2>
              <p className="text-sm text-secondary-foreground">{ts('widget.intro')}</p>
              <WidgetForm code={server.code} hasSecret={server.widget.hasContextSecret}
                defaults={{
                  mode: server.widget.contextKeyMode ?? '',
                  contextIssuer: server.widget.contextIssuer,
                  jwksUrl: server.widget.contextJwksUrl ?? '',
                  embedOrigins: server.widget.embedOrigins.join('\n'),
                }} labels={await widgetFormLabels()} reauthHref={reauthHref} />
            </Card>
            <Card className="flex min-w-0 flex-col gap-3 p-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold">{ts('widget.snippet')}</h2>
                <CopyButton label={ts('ui.copyScript')} copiedLabel={ts('ui.copied')} text={snippet} />
              </div>
              <pre className="min-w-0 rounded-control bg-card-soft p-3 whitespace-pre-wrap wrap-anywhere"><code>{snippet}</code></pre>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="font-medium">{ts('widget.embedKey')}</span>
                <code className="min-w-0 wrap-anywhere" data-testid="embed-key">{server.widget.embedKey}</code>
                <CopyButton label={ts('ui.copyKey')} copiedLabel={ts('ui.copied')} text={server.widget.embedKey} />
              </div>
              <p className="text-secondary-foreground">{ts('widget.embedKeyHint')}</p>
              <dl className="grid grid-cols-1 gap-2 border-t border-border pt-3 tablet:grid-cols-2">
                <dt className="text-secondary-foreground">{ts('widget.audience')}</dt><dd>smartup-hub</dd>
                <dt className="text-secondary-foreground">{ts('widget.lifetime')}</dt><dd>{ts('widget.lifetimeValue')}</dd>
              </dl>
            </Card>
          </>
        )}
        {tab === 'push' && (
          <Card className="flex min-w-0 flex-col gap-4 p-4">
            <h2 className="text-base font-semibold">{ts('push.title')}</h2>
            <p className="text-sm text-secondary-foreground">{ts('push.intro')}</p>
            <PushForm code={server.code} pushUrl={server.push.pushUrl ?? ''} hasSecret={server.push.hasPushSecret} labels={await pushFormLabels()} reauthHref={reauthHref} />
            <div className="flex flex-col gap-1 rounded-control bg-card-soft p-3 text-sm wrap-anywhere">
              <h3 className="font-semibold">{ts('push.signature')}</h3>
              <p><code>{ts('push.signatureValue')}</code> {ts('push.signatureHint')}</p>
            </div>
          </Card>
        )}
        {tab === 'access' && (
          <Card className="flex min-w-0 flex-col items-start gap-3 p-4">
            <h2 className="font-semibold">{ts('stateTitle')}</h2>
            <p className="text-sm text-secondary-foreground">{ts(active ? 'ui.enabled' : 'ui.disabled')}</p>
            {server.isDefault && <p className="rounded-control bg-label-orange-bg p-3 text-sm text-label-orange-fg">{ts('ui.defaultImpact')}</p>}
            {active ? (
              <ConfirmDialog action={disableServerAction} fields={fields} triggerVariant="secondary"
                labels={{ open: ts('disable'), title: ts('confirmTitle', { name: server.name }), text: ts('confirmText'),
                  confirm: ts('confirm'), cancel: ts('cancel'), close }} />
            ) : (
              <form action={enableServerAction}>
                {hidden}
                <SubmitButton>{ts('enable')}</SubmitButton>
              </form>
            )}
          </Card>
        )}
      </SettingsLayout>
    </>
  );
}
