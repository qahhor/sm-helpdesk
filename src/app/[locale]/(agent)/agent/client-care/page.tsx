import { ChevronDown, CirclePlus, Clock3, Settings2, SlidersHorizontal } from 'lucide-react';
import { contactsEnabled } from '@/modules/hdt/api/contacts';
import { getTranslations } from 'next-intl/server';
import { cn } from '@/ui/cn';
import { EmptyState } from '@/ui/components/EmptyState';
import { notFound } from 'next/navigation';
import { localizedTitle } from '@/i18n/page-metadata';
import { firstParam } from '@/lib/search-params';
import { activityKinds, careBoard, CARE_MANUAL, CARE_STATUSES, CLIENT_FLAGS, isHdtError } from '@/modules/hdt/api/client-care';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Card } from '@/ui/components/card';
import { Table, TableFrame, Td, Th, THead, Tr } from '@/ui/components/DataTable';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { TextLink } from '@/ui/components/TextLink';
import { CareForm } from './CareForm';
import { careText, Choice, Fields, Note, root } from './view';

export const generateMetadata = localizedTitle('agent.clientCare.title');

export default async function CarePage({ searchParams }: PageProps<'/[locale]/agent/client-care'>) {
  const ctx = await requireStaffActor();
  const q = await searchParams;
  const filters = Object.fromEntries(
    ['category', 'signal', 'ownerId', 'orgId', 'status', 'before'].flatMap((k) => {
      const value = firstParam(q[k]);
      return value ? [[k, value]] : [];
    }),
  );
  const mine = q.mine === '1';
  const risk = q.risk === '1';
  const overdue = q.overdue === '1';
  const { t, d, agent, signal, errors } = await careText();
  const month = await getTranslations('agent.careReport');
  const board = await careBoard(ctx, { ...filters, mine, risk, overdue }).catch((error) => {
    if (!isHdtError(error)) throw error;
    if (error.code === 'invalid_input') return null;
    notFound();
  });
  if (!board)
    return (
      <Alert tone="danger">
        {t('invalid')} <TextLink href={root}>{t('reset')}</TextLink>
      </Alert>
    );
  const { orgs, rows, total, next, staff, settings } = board;
  const closed = filters.status === 'closed';
  const orgOptions = orgs.map((o) => [o.orgId, o.name] as const);
  const owners = staff.filter((p) => p.role === 'care').map((p) => [p.userId, p.name] as const);
  const active = [
    orgOptions.find(([id]) => id === filters.orgId)?.[1],
    filters.category && `${t('category')} ${filters.category}`,
    filters.signal && signal(filters.signal),
    filters.status && t(filters.status),
    owners.find(([id]) => id === filters.ownerId)?.[1],
  ].filter(Boolean);
  const summary =
    'flex min-h-control cursor-pointer list-none items-center gap-2 rounded-control text-sm font-semibold outline-none hover:text-link focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden';
  const arrow = (
    <ChevronDown
      aria-hidden
      className="ms-auto size-4 shrink-0 motion-safe:transition-transform group-open:rotate-180"
    />
  );
  const cursor = new URLSearchParams({
    ...filters,
    ...(mine ? { mine: '1' } : {}),
    ...(risk ? { risk: '1' } : {}),
    ...(overdue ? { overdue: '1' } : {}),
    before: next ?? '',
  });
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PageHeader
        title={t('title')}
        action={
          <div className="flex flex-wrap items-center gap-3">
            <TextLink href={root + '/prevention'} variant="standalone">{t('prevention')}</TextLink>
            {ctx.actor.staffRole === 'admin' && <TextLink href={root + '/preview'} variant="standalone">{t('trial')}</TextLink>}
            <TextLink href={root + '/report'} variant="standalone">{month('report')}</TextLink>
          </div>
        }
        breadcrumbsLabel={agent('breadcrumbs')}
        breadcrumbs={[{ href: '/agent/metrics/clients', label: agent('metrics.nav.clients') }, { label: t('title') }]}
      />
      {await contactsEnabled() && <TextLink href="/agent/contacts">{agent('ccw.title')}</TextLink>}
      {q.saved === '1' && <Alert tone="success">{t('saved')}</Alert>}
      {!settings.enabled && <Alert>{t('disabled')}</Alert>}
      {settings.enabled && !board.duty && ctx.actor.staffRole === 'admin' && <Alert>{t('noDuty')}</Alert>}
      {orgs.length === 0 && <Alert>{t('noOrgs')}</Alert>}
      <p className="flex items-start gap-2 text-sm text-secondary-foreground">
        <Clock3 aria-hidden className="mt-0.5 size-4 shrink-0" /> {t('intro')}
      </p>
      <div className="flex flex-col items-stretch gap-3 empty:hidden tablet:flex-row tablet:items-start">
        {settings.enabled && orgs.length > 0 && (
          <Card className="min-w-0 px-4 py-1 tablet:flex-1">
            <details id="new-case" open={q.contact === '1' && !!filters.orgId} className="group scroll-mt-header open:pb-3">
              <summary className={cn(summary, 'text-link')}>
                <CirclePlus aria-hidden className="size-5" />
                {t('open')}
                {arrow}
              </summary>
              <CareForm kind="open" errors={errors} label={t('open')} primary>
                <Fields />
                <Choice
                  name="orgId"
                  label={t('org')}
                  choices={[['', t('org')], ...orgOptions]}
                  value={filters.orgId ?? ''}
                />
                <Choice name="reason" value={q.contact === '1' ? 'other' : undefined} label={t('signalType')} choices={CARE_MANUAL.map((k) => [k, t(k)])} />
                <Note label={t('note')} />
              </CareForm>
            </details>
          </Card>
        )}
        {ctx.actor.staffRole === 'admin' && (
          <Card className="min-w-0 px-4 py-1 tablet:flex-1">
            <details open={!settings.enabled} className="group open:pb-3">
              <summary className={summary}>
                <Settings2 aria-hidden className="size-5" />
                {t('settings')}
                {arrow}
              </summary>
              <CareForm kind="settings" errors={errors} label={t('save')}>
                <p className="mt-2 text-sm">{t('pilot')}</p>
                <p className="text-sm text-secondary-foreground">{t('automation')}</p>
                <Label>
                  <input type="checkbox" name="enabled" defaultChecked={settings.enabled} /> {t('enabled')}
                </Label>
                <Choice
                  name="ownerId"
                  label={t('duty')}
                  choices={owners}
                  empty={t('unassigned')}
                  value={settings.ownerId ?? ''}
                />
              </CareForm>
            </details>
          </Card>
        )}
      </div>
      <Card className="px-4 py-2">
        <form key={cursor.toString()} className="flex flex-col gap-2" method="get">
          <details className="group">
            <summary className={summary}>
              <SlidersHorizontal aria-hidden className="size-4 shrink-0" />
              {t('filters')}
              {active.length > 0 && (
                <span className="min-w-0 truncate text-sm font-medium text-link">{active.join(' · ')}</span>
              )}
              {arrow}
            </summary>
            <div className="grid gap-3 py-2 tablet:grid-cols-2 desktop:grid-cols-5">
              <Choice name="orgId" label={t('org')} choices={orgOptions} empty={t('any')} value={filters.orgId} />
              <Choice
                name="category"
                label={t('category')}
                choices={['A', 'B', 'C', 'D'].map((k) => [k, k])}
                empty={t('any')}
                value={filters.category}
              />
              <Choice
                name="signal"
                label={t('signalType')}
                choices={[...CLIENT_FLAGS, ...activityKinds, ...CARE_MANUAL].map((k) => [k, signal(k)])}
                empty={t('any')}
                value={filters.signal}
              />
              <Choice
                name="status"
                label={t('status')}
                choices={CARE_STATUSES.map((k) => [k, t(k)])}
                empty={t('active')}
                value={filters.status}
              />
              <Choice name="ownerId" label={t('owner')} choices={owners} empty={t('any')} value={filters.ownerId} />
            </div>
          </details>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-2">
            <Label className="flex min-h-control cursor-pointer items-center gap-2 rounded-control px-2 hover:bg-accent has-checked:bg-selected has-checked:text-selected-foreground">
              <input className="size-4 accent-primary" type="checkbox" name="mine" value="1" defaultChecked={mine} />{' '}
              {t('mine')}
            </Label>
            <Label className="flex min-h-control cursor-pointer items-center gap-2 rounded-control px-2 hover:bg-accent has-checked:bg-selected has-checked:text-selected-foreground">
              <input className="size-4 accent-primary" type="checkbox" name="risk" value="1" defaultChecked={risk} />{' '}
              {t('risk')}
            </Label>
            <Label className="flex min-h-control cursor-pointer items-center gap-2 rounded-control px-2 hover:bg-accent has-checked:bg-selected has-checked:text-selected-foreground">
              <input
                className="size-4 accent-primary"
                type="checkbox"
                name="overdue"
                value="1"
                defaultChecked={overdue}
              />{' '}
              {t('overdue')}
            </Label>
            <div className="flex items-center gap-4 max-tablet:w-full tablet:ms-auto">
              <SubmitButton>{t('apply')}</SubmitButton>
              <TextLink href={root} variant="standalone">
                {t('reset')}
              </TextLink>
            </div>
          </div>
        </form>
      </Card>
      <h2 className="text-base font-semibold">{t('found', { count: total })}</h2>
      {!rows.length && (
        <Card>
          <EmptyState
            text={t('empty')}
            kind="no-results"
            reset={mine || risk || overdue || active.length ? { href: root, label: t('reset') } : undefined}
          />
        </Card>
      )}
      {rows.length > 0 && (
        <TableFrame label={t('title')}>
          <Table className="max-laptop:block">
            <THead className="max-laptop:sr-only">
              <tr>
                {['org', 'signals', 'status', 'owner', 'contactDue', closed ? 'closed' : 'next'].map((key) => (
                  <Th key={key} className="whitespace-normal">
                    {t(key)}
                  </Th>
                ))}
              </tr>
            </THead>
            <tbody className="max-laptop:block">
              {rows.map((row) => (
                <Tr key={row.caseId} className="max-laptop:grid max-laptop:gap-2 max-laptop:p-4">
                  <th scope="row" className="min-w-0 text-start font-medium laptop:px-3 laptop:py-3">
                    <TextLink
                      href={`${root}/${row.caseId}`}
                      className="inline-flex items-center font-semibold wrap-anywhere max-laptop:min-h-control"
                      variant="standalone"
                    >
                      {row.name}
                    </TextLink>
                    <div className="flex flex-wrap items-center gap-1">
                      {row.category && <StatusLabel tone="gray">{row.category}</StatusLabel>}
                      {!closed && row.high && <StatusLabel tone="orange">{t('high')}</StatusLabel>}
                    </div>
                  </th>
                  <Td className="max-laptop:h-auto max-laptop:p-0">
                    {row.risk && <div className="mb-1 font-semibold text-label-orange-fg">{t('risk')}</div>}
                    {row.signals.length ? row.signals.map(signal).join(', ') : t('noActiveSignals')}
                  </Td>
                  <Td className="max-laptop:h-auto max-laptop:p-0">
                    <div className="flex flex-wrap gap-1">
                      <StatusLabel tone={closed ? 'gray' : 'blue'}>{t(row.status)}</StatusLabel>
                      {row.overdue && <StatusLabel tone="danger">{t('overdue')}</StatusLabel>}
                      {row.contactSoon && <StatusLabel tone="orange">{t('contactSoon')}</StatusLabel>}
                    </div>
                  </Td>
                  <Td className="min-w-0 wrap-anywhere max-laptop:h-auto max-laptop:p-0">
                    <span aria-hidden className="me-2 text-secondary-foreground laptop:hidden">
                      {t('owner')}
                    </span>
                    {staff.find((p) => p.userId === row.ownerId)?.name ?? t(row.ownerId ? 'former' : 'unassigned')}
                  </Td>
                  <Td className="max-laptop:h-auto max-laptop:p-0">
                    {row.contactedOn ? (
                      <>
                        {t('contacted')}
                        <span className="ms-2 text-secondary-foreground laptop:hidden">
                          {d.dateTime(row.contactedOn)}
                        </span>
                      </>
                    ) : (
                      <>
                        <span aria-hidden className="me-2 text-secondary-foreground laptop:hidden">
                          {t('contactDue')}
                        </span>
                        {d.dateTime(row.contactDueOn)}
                      </>
                    )}
                  </Td>
                  <Td className="font-medium max-laptop:h-auto max-laptop:p-0">
                    <span aria-hidden className="me-2 text-secondary-foreground laptop:hidden">
                      {t(closed ? 'closed' : 'next')}
                    </span>
                    {row.closedOn ? (
                      d.dateTime(row.closedOn)
                    ) : (
                      <>
                        <div>
                          {t(
                            !row.ownerId
                              ? 'assign'
                              : row.status === 'review'
                                ? 'checkTask'
                                : row.status === 'working'
                                  ? 'workTask'
                                  : 'callTask',
                          )}
                        </div>
                        {row.nextDueOn && row.deadline && (
                          <div className="text-secondary-foreground">{d.dateTime(row.deadline)}</div>
                        )}
                      </>
                    )}
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </TableFrame>
      )}
      {next && <TextLink href={`${root}?${cursor.toString()}`}>{t('more')}</TextLink>}
    </div>
  );
}
