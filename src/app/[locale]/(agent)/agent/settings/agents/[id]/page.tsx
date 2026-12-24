import { ArrowLeft, History, ShieldCheck, Zap } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/ui/components/button';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { fromParams, href } from '../directory';
import { localizedTitle } from '@/i18n/page-metadata';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { firstParam } from '@/lib/search-params';
import { agentToolCalls, readAgentToken } from '@/modules/hda/api/agent-admin';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';

import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { PageHeader } from '@/ui/components/PageHeader';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { ConfirmDialog } from '@/ui/components/ConfirmDialog';
import { settingsNav } from '../../sections';
import { eventParentAction, revokeTokenAction } from '../actions';
import { tokenFormProps } from '../form-labels';
import { TokenForm } from '../TokenForm';
import { STATE_TONES } from '../TokenList';
import { TicketRef } from '@/ui/components/TicketRef';
import { Table, THead, Td, Th, Tr } from '@/ui/components/DataTable';
import { Pagination } from '@/ui/components/Pagination';

export const generateMetadata = localizedTitle('agent.settings.agents.title');

// Токен AI-сотрудника (экран 8.12; план M8b, задача 3, решения 27-29): перечень инструментов, адреса, предел и срок,
// отметка "для событий", отзыв одним действием с подтверждением и журнал вызовов страницами по 50. Журнал без
// аргументов и ответов: время, инструмент, итог, объекты, длительность.

const DONE = new Set(['saved', 'revoked', 'eventParentSet', 'eventParentCleared']);
const ERRORS = new Set(['forbidden', 'stale_session', 'invalid_input', 'not_found']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const STATUS_TONES = { ok: 'green', refused: 'danger', invalid: 'orange', rate_limited: 'orange', error: 'danger' } as const;

export default async function AgentTokenPage({ params, searchParams }: PageProps<'/[locale]/agent/settings/agents/[id]'>) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const { id } = await params;
  const token = await readAgentToken(staff, id);
  if (!token) notFound();
  const query = await searchParams;
  const done = firstParam(query.done);
  const error = firstParam(query.error);
  const cursorParam = firstParam(query.cursor);
  const cursor = cursorParam && UUID.test(cursorParam) ? cursorParam : null;
  const t = await getTranslations('agent');
  const a = await getTranslations('agent.settings.agents');
  const c = await getTranslations('common');
  const d = await getDates();
  const locale = await getLocale();
  const selection = fromParams(query);
  const fields = { tokenId: token.tokenId, ...selection };
  const here = href(selection, token.tokenId);
  const reauthHref = `/${locale}/staff/login?reauth=1&next=${encodeURIComponent(`/${locale}${here}`)}`;
  const [form, log] = await Promise.all([tokenFormProps('edit'), agentToolCalls(staff, { tokenId: token.tokenId, cursor })]);
  const time = (value: Date) => d.dateTime(value);
  const revoked = token.state === 'revoked';
  return (
    <>
      <PageHeader
        title={token.name}
        breadcrumbs={[
          { label: t('home.title'), href: '/agent' },
          { label: t('settings.title'), href: '/agent/settings' },
          { label: a('title'), href: href(selection) },
          { label: token.name },
        ]}
        breadcrumbsLabel={t('breadcrumbs')}
        action={
          // Главное действие в шапке (HDA1, часть Е, находка У12): раньше "Отозвать" стояло под журналом на 50 строк.
          revoked ? undefined : (
            <ConfirmDialog
              action={revokeTokenAction}
              fields={fields}
              labels={{ open: a('revoke.open'), title: a('revoke.title', { name: token.name }), text: a('revoke.text'), confirm: a('revoke.confirm'), cancel: a('revoke.cancel'), close: a('revoke.close') }}
            />
          )
        }
      />
      <SettingsLayout {...await settingsNav('agents')}>
        {done && DONE.has(done) && <FocusNotice dropParams={['done']}><Alert tone="success">{a(`done.${done}`)}</Alert></FocusNotice>}
        {error && ERRORS.has(error) && (
          <FocusNotice dropParams={['error']}><Alert tone="danger">
            {a(`errors.${error}`)}
            {error === 'stale_session' && (
              <>
                {' '}
                <a href={reauthHref} className="font-semibold underline">
                  {a('reauth')}
                </a>
              </>
            )}
          </Alert></FocusNotice>
        )}
        <Card className="@container min-w-0">
          <CardContent className="flex flex-col gap-4 pt-4 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <StatusLabel tone={STATE_TONES[token.state]}>{a('states.' + token.state)}</StatusLabel>
              {token.isEventParent && <StatusLabel tone="teal">{a('eventParent.mark')}</StatusLabel>}
              <span className="text-secondary-foreground">{a('last4', { last4: token.last4 })}</span>
              <Link href={href(selection)} className="ms-auto inline-flex min-h-control items-center gap-1 font-medium text-link hover:underline">
                <ArrowLeft aria-hidden className="size-4" />{a('ui.back')}
              </Link>
            </div>
            <dl className="grid gap-3 wrap-anywhere @sm:grid-cols-2 @3xl:grid-cols-4">
              {[
                [a(revoked ? 'ui.previous' : 'columns.tools'), a('toolCounts', { read: token.readTools, write: token.writeTools })],
                [a(token.revokedAt ? 'revokedAt' : 'columns.expiresAt'), time(token.revokedAt ?? token.expiresAt)],
                [a('columns.lastUsedAt'), token.lastUsedAt ? time(token.lastUsedAt) : a('never')],
                [a('columns.calls'), a('callsOf', { calls: token.callsToday, limit: token.dailyLimit })],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs text-secondary-foreground">{label}</dt>
                  <dd className="mt-1 font-semibold tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
            {token.state !== 'active' && <Alert live={false}>{a(revoked ? 'ui.revoked' : 'ui.expired')}</Alert>}
            {token.state === 'active' && token.callsToday >= token.dailyLimit && <p className="font-semibold text-label-orange-fg">{a('ui.full')}</p>}
            {revoked ? (
              <div className="flex flex-wrap gap-1">{token.tools.map(tool => <StatusLabel key={tool} tone="gray" className="whitespace-normal">{a('tools.' + tool)}</StatusLabel>)}</div>
            ) : (
              <nav aria-label={a('ui.details')} className="flex flex-wrap gap-2 border-t border-border pt-3">
                <a href="#access" className={buttonVariants({ variant: 'secondary' })}><ShieldCheck aria-hidden className="size-4" />{a('ui.change')}</a>
                {token.state === 'active' && <a href="#events" className={buttonVariants({ variant: 'secondary' })}><Zap aria-hidden className="size-4" />{a('ui.events')}</a>}
                <a href="#calls" className={buttonVariants({ variant: 'secondary' })}><History aria-hidden className="size-4" />{a('ui.log')}</a>
              </nav>
            )}
          </CardContent>
        </Card>

        {!revoked && (
          <Card id="access" className="@container min-w-0 scroll-mt-header">
            <CardHeader>
              <h2 className="text-base font-semibold">{a('form.editTitle')}</h2>
            </CardHeader>
            <CardContent>
              {/* Ключ по времени изменения: после сохранения форма берёт сохранённые значения заново. */}
              <TokenForm
                key={token.modifiedOn.toISOString()}
                tokenId={token.tokenId}
                defaults={{ name: token.name, tools: token.tools, allowedIps: token.allowedIps.join('\n'), expiresAt: token.expiresAt.toISOString().slice(0, 10), dailyLimit: String(token.dailyLimit) }}
                {...form}
                selection={selection}
                reauthHref={reauthHref}
                tokenHref={`/${locale}/agent/settings/agents`}
              />
            </CardContent>
          </Card>
        )}

        {token.state === 'active' && (
          <Card id="events" className="scroll-mt-header">
            <CardHeader>
              <h2 className="text-base font-semibold">{a('eventParent.title')}</h2>
            </CardHeader>
            <CardContent className="flex flex-col items-start gap-3">
              <p className="text-sm text-secondary-foreground">{a(token.isEventParent ? 'eventParent.on' : 'eventParent.off')}</p>
              {/* Смена получателя событий агента с подтверждением (HDA1, часть Е, находка У12). */}
              <ConfirmDialog
                action={eventParentAction}
                fields={{ ...fields, ...(token.isEventParent ? { clear: '1' } : {}) }}
                tone="primary"
                triggerVariant="secondary"
                testId="token-event-parent-open"
                labels={{
                  open: a(token.isEventParent ? 'eventParent.clear' : 'eventParent.set'),
                  title: a(token.isEventParent ? 'eventParent.clearTitle' : 'eventParent.setTitle', { name: token.name }),
                  text: a(token.isEventParent ? 'eventParent.clearText' : 'eventParent.setText'),
                  confirm: a(token.isEventParent ? 'eventParent.clear' : 'eventParent.set'),
                  cancel: a('revoke.cancel'),
                  close: a('revoke.close'),
                }}
              />
            </CardContent>
          </Card>
        )}

        <Card id="calls" className="@container min-w-0 scroll-mt-header">
          <CardContent className="flex flex-col gap-3 pt-4">
            <h2 className="text-base font-semibold">{a('calls.title')}</h2>
            <p className="text-sm text-secondary-foreground">{a('calls.intro')}</p>
            {log.items.length === 0 ? (
              <p className="text-sm text-muted-foreground">{a('calls.empty')}</p>
            ) : (
              <div className="min-w-0">
                <Table aria-label={a('calls.title')} className="block @3xl:table">
                  <THead className="sr-only @3xl:not-sr-only @3xl:table-header-group">
                    <tr>
                      {(['time', 'tool', 'status', 'objects', 'duration'] as const).map((column) => (
                        <Th key={column}>{a(`calls.columns.${column}`)}</Th>
                      ))}
                    </tr>
                  </THead>
                  <tbody className="block @3xl:table-row-group">
                    {log.items.map((item) => (
                      <Tr key={item.callId} data-agent-call={item.tool} className="grid grid-cols-1 gap-1 py-3 @sm:grid-cols-2 @3xl:table-row [&>td]:h-auto">
                        <Td className="px-0 py-1 @3xl:p-3">{time(item.createdOn)}</Td>
                        <Td className="min-w-0 px-0 py-1 @3xl:p-3">
                          <code className="wrap-anywhere font-mono">{item.tool}</code>
                          {item.isRun && <span className="block text-muted-foreground">{a('calls.run')}</span>}
                        </Td>
                        <Td className="min-w-0 px-0 py-1 @3xl:p-3">
                          <StatusLabel tone={STATUS_TONES[item.status]}>{a(`calls.statuses.${item.status}`)}</StatusLabel>
                        </Td>
                        <Td className="px-0 py-1 wrap-anywhere @3xl:p-3">
                          <span className="me-1 text-secondary-foreground @3xl:hidden">{a('calls.columns.objects')}</span>
                          {item.objectRefs.length === 0
                            ? a('calls.noObjects')
                            : item.objectRefs.map((ref, index) => (
                                <span key={`${ref.kind}-${String(ref.ref)}`}>
                                  {index > 0 && ', '}
                                  {ref.kind === 'ticket' ? (
                                    <TicketRef number={Number(ref.ref)} variant="inline" />
                                  ) : (
                                    a(`calls.refs.${ref.kind}`, { ref: String(ref.ref) })
                                  )}
                                </span>
                              ))}
                        </Td>
                        <Td className="px-0 py-1 tabular-nums @3xl:p-3">{a('calls.ms', { ms: item.durationMs })}</Td>
                      </Tr>
                    ))}
                  </tbody>
                </Table>
              </div>
            )}
            {/* Журнал страницами по 50 общим Pagination (HDA2, Д1): к новым и дальше. */}
            <Pagination
              label={a('calls.pages')}
              labels={{ prev: c('pagination.prev'), next: c('pagination.next'), first: c('pagination.first'), page: c.raw('pagination.page') as string }}
              {...(cursor ? { firstHref: here + '#calls' } : {})}
              {...(log.nextCursor ? { nextHref: href(selection, token.tokenId, { cursor: log.nextCursor }) + '#calls' } : {})}
            />
          </CardContent>
        </Card>

      </SettingsLayout>
    </>
  );
}
