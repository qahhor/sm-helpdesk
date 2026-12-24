import { Building2, Eye, LockKeyhole, MessagesSquare, Plus, X } from 'lucide-react';
import { formatTicketRef } from '@/lib/ticket-ref';
import { cn } from '@/ui/cn';
import { buttonVariants } from '@/ui/components/button';
import { KeptForm } from './KeptForm';
import { ProblemFilters } from './ProblemFilters';
import { type QueueParams, readQueue, problemHref, queueQuery } from './queue';
import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { firstParam } from '@/lib/search-params';
import { HDP_ERROR_CODES, isProblemWriter, problemRef } from '@/modules/hdp/api';
import { listProblemsPage } from '@/modules/hdp/api/problems';
import { Pagination } from '@/ui/components/Pagination';
import { listActiveModules } from '@/modules/hdr/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';

import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { wholeListFooter } from '@/ui/components/list-footer';
import { Table, TableFrame, Td, Th, THead, Tr } from '@/ui/components/DataTable';
import { EmptyState } from '@/ui/components/EmptyState';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { ListPage } from '@/ui/components/ListPage';
import { SectionTitle } from '@/ui/components/typography';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { listSpikes } from '@/modules/hda/api/agent-jobs';
import { createProblemAction } from './actions';
import { SpikesBlock } from './SpikesBlock';
import { PROBLEM_STATUS_TONE } from './status-tone';
import { SubmitButton } from '@/ui/components/SubmitButton';

export const generateMetadata = localizedTitle('agent.problems.title');

export default async function AgentProblemsPage({ searchParams }: { searchParams: Promise<QueueParams> }) {
  const staff = await requireStaffActor();
  const t = await getTranslations('agent');
  const c = await getTranslations('common');
  const s = await getTranslations('agent.problems');
  const locale = await getLocale();
  const d = await getDates();
  const search = await searchParams;
  const rawStatus = firstParam(search.status) ?? '';
  const error = rawStatus.startsWith('error-') ? rawStatus.slice(6) : null;
  const desk = await getTranslations('agent.problems.desk');
  const queue = readQueue(search);
  const { status, after, ...filters } = queue;
  const { items: rows, next, counts } = await listProblemsPage(staff, { ...filters, status: status === 'all' ? undefined : status, after });
  const pageHref = (cursor?: string) => problemHref({ ...queue, after: cursor });
  const back = queueQuery(queue);
  const kept = { findings: s('form.findings'), reauth: s('form.reauth'), reauthHref: `/${locale}/staff/login?reauth=1&next=${encodeURIComponent(`/${locale}/agent/problems?create=1`)}` };
  const modules = await listActiveModules(staff.actor, locale);
  const moduleName = new Map(modules.map((m) => [m.moduleId, m.name]));
  const canWrite = isProblemWriter(staff);
  const spikes = (await listSpikes(staff)).map((row) => ({ ...row, detectedOn: row.detectedOn.toISOString(), problemRef: row.problemNumber !== null ? problemRef(row.problemNumber) : null }));
  const when = (iso: string) => d.dateTime(new Date(iso));

  const filtered = Boolean(status !== 'all' || queue.moduleId || queue.q || queue.kind || queue.visibility || after);
  const creating = canWrite && firstParam(search.create) === '1';

  return (
    <ListPage
      title={s('title')}
      breadcrumbs={[{ label: t('nav.groups.knowledge') }, { label: s('title') }]}
      breadcrumbsLabel={t('breadcrumbs')}
      action={canWrite && !creating ? (
        <Link href={problemHref(queue) + (back ? '&' : '?') + 'create=1'} className={buttonVariants()}>
          <Plus aria-hidden className="size-4" />{s('create')}
        </Link>
      ) : undefined}
      notices={
        <>
          {error && <Alert tone="danger">{s(`errors.${(HDP_ERROR_CODES as readonly string[]).includes(error) ? error : 'forbidden'}`, { kinds: '' })}</Alert>}
          {creating && (
            <Card id="problem-create" className="@container">
              <CardHeader className="flex-row flex-wrap items-center justify-between gap-2">
                <SectionTitle>{s('createTitle')}</SectionTitle>
                <Link href={problemHref(queue)} className={buttonVariants({ variant: 'ghost', size: 'small' })}>
                  <X aria-hidden className="size-4" />{s('confirm.cancel')}
                </Link>
              </CardHeader>
              <CardContent className="grid gap-5 @3xl:grid-cols-[2fr_1fr]">
                <KeptForm action={createProblemAction} labels={kept} testId="problem-new" className="flex min-w-0 flex-col gap-2">
                  <input type="hidden" name="back" value={back} />
                  <Label htmlFor="problem-new-title">{s('internalTitle')}</Label>
                  <Input id="problem-new-title" name="internalTitle" required maxLength={200} placeholder={desk('titleExample')} aria-describedby="problem-new-title-hint" />
                  <p id="problem-new-title-hint" className="text-caption text-secondary-foreground">{s('internalTitleHint')}</p>
                  <Label htmlFor="problem-new-module">{s('fields.module')}</Label>
                  <Select id="problem-new-module" name="moduleId" defaultValue={queue.moduleId ?? ''}>
                    <option value="">{s('fields.noModule')}</option>
                    {modules.map((m) => <option key={m.moduleId} value={m.moduleId}>{m.name}</option>)}
                  </Select>
                  <SubmitButton className="mt-1 self-start">{s('create')}</SubmitButton>
                </KeptForm>
                <KeptForm action={createProblemAction} labels={kept} testId="problem-from-ticket" className="flex min-w-0 flex-col gap-2 rounded-control bg-card-soft p-4">
                  <input type="hidden" name="back" value={back} />
                  <input type="hidden" name="source" value="ticket" />
                  <Label htmlFor="problem-new-ticket">{desk('fromTicket')}</Label>
                  <Input id="problem-new-ticket" name="ticket" required maxLength={20} placeholder={formatTicketRef(1008)} aria-describedby="problem-new-source" />
                  <p id="problem-new-source" className="text-caption text-secondary-foreground">{desk('fromHint')}</p>
                  <SubmitButton variant="secondary" className="mt-auto self-start">{desk('createLink')}</SubmitButton>
                </KeptForm>
              </CardContent>
            </Card>
          )}
          <SpikesBlock
            rows={spikes}
            canWrite={canWrite}
            labels={{
              title: s('spikes.title'),
              intro: s('spikes.intro'),
              counts: (row) => s('spikes.counts', { orgs: row.orgCount, tickets: row.ticketCount, minutes: row.windowMinutes, when: when(row.detectedOn) }),
              problem: s('spikes.problem'),
              create: s('spikes.create'),
              titleLabel: s('spikes.titleLabel'),
              defaultTitle: (row) => s('spikes.defaultTitle', { signature: row.signature.slice(0, 8) }),
            }}
          />
        </>
      }
      toolbar={<ProblemFilters queue={queue} modules={modules} counts={counts} />}
      pagination={
        next || after ? (
          <Pagination
            label={c('pagination.label')}
            labels={{ prev: c('pagination.prev'), next: c('pagination.next'), first: c('pagination.first'), page: c.raw('pagination.page') as string }}
            firstHref={after ? pageHref() : undefined}
            nextHref={next ? pageHref(next) : undefined}
          />
        ) : undefined
      }
      empty={
        rows.length === 0 ? (
          <EmptyState kind={filtered ? 'no-results' : 'empty'} title={filtered ? desk('noMatch') : s('empty')} text={filtered ? desk('tryAgain') : canWrite ? s('emptyText') : desk('readOnly')} {...(filtered ? { reset: { href: '/agent/problems', label: c('list.resetFilters') } } : {})} />
        ) : undefined
      }
    >
      <TableFrame label={s('title')} className="@container" footer={next || after ? undefined : await wholeListFooter(rows.length)}>
        <Table aria-label={s('title')} data-testid="agent-problems" className="@max-4xl:block">
          <THead className="@max-4xl:sr-only">
            <tr>
              <Th>{desk('problem')}</Th>
              <Th>{s('columns.status')}</Th>
              <Th numeric>{s('columns.tickets')}</Th>
              <Th numeric>{s('columns.orgs')}</Th>
              <Th>{desk('last')}</Th>
            </tr>
          </THead>
          <tbody className="@max-4xl:block">
            {rows.map((row) => {
              const href = problemHref(queue, row.number);
              const statusLabel = <StatusLabel tone={PROBLEM_STATUS_TONE[row.status]}>{s(`statuses.${row.status}`)}</StatusLabel>;
              const last = row.lastSeenOn ? d.dateTime(row.lastSeenOn) : desk('noTickets');
              const count = (
                <Link href={problemHref(queue, row.number, 'tickets')} aria-label={desk('openTickets', { ref: problemRef(row.number), count: row.ticketCount })}
                  className="relative inline-flex min-h-control-small items-center gap-1.5 rounded-control px-2 font-semibold tabular-nums text-link hover:bg-selected hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                  <MessagesSquare aria-hidden className="size-4" />{row.ticketCount}
                </Link>
              );
              return (
                <Tr key={row.number} data-problem={row.number} className="group relative @max-4xl:block">
                  <Td className="w-full min-w-0 py-3 @max-4xl:block @max-4xl:h-auto">
                    <Link href={href} className="rounded-control font-semibold wrap-anywhere text-foreground underline-offset-2 after:absolute after:inset-0 group-hover:text-link hover:underline focus-visible:ring-2 focus-visible:ring-ring">
                      <span className="me-2 whitespace-nowrap text-link tabular-nums">{problemRef(row.number)}</span>{row.internalTitle}
                    </Link>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption wrap-anywhere text-secondary-foreground">
                      <span>{row.moduleId ? moduleName.get(row.moduleId) ?? desk('inactive') : desk('noModule')}</span>
                      {row.kind === 'outage' && <StatusLabel tone={row.restoredOn ? 'gray' : 'danger'}>{s('outage.label')}</StatusLabel>}
                      <span className={cn('inline-flex items-center gap-1', row.showToClients && 'text-label-teal-fg')}>
                        {row.showToClients ? <Eye aria-hidden className="size-3.5" /> : <LockKeyhole aria-hidden className="size-3.5" />}
                        {row.showToClients ? desk('view.shown') : desk('view.hidden')}
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-caption text-secondary-foreground @4xl:hidden">
                      {statusLabel}{count}
                      <span className="inline-flex items-center gap-1"><Building2 aria-hidden className="size-4" /><span className="sr-only">{s('columns.orgs')}</span>{row.orgCount}</span>
                      <span className="ms-auto">{last}</span>
                    </div>
                  </Td>
                  <Td className="@max-4xl:hidden">{statusLabel}</Td>
                  <Td numeric className="@max-4xl:hidden">{count}</Td>
                  <Td numeric className="@max-4xl:hidden">{row.orgCount}</Td>
                  <Td className="whitespace-nowrap text-caption text-secondary-foreground tabular-nums @max-4xl:hidden">{last}</Td>
                </Tr>
              );
            })}
          </tbody>
        </Table>
      </TableFrame>
    </ListPage>
  );
}
