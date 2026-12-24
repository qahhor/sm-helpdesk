import { ArrowRight, ExternalLink, Search, X } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { formatTicketRef, ticketPath } from '@/lib/ticket-ref';
import { problemRef } from '@/modules/hdp/api';
import { isDevelopmentRole } from '@/modules/hdt/api';
import type { requireStaffActor } from '@/modules/hdu/api';
import { DEV_TASK_CLOSED, DEV_TASK_QUERY_MAX, DEV_TASK_REF_MAX, DEV_TASK_TITLE_MAX, DEV_TASK_URL_MAX,
  devTrackerMode, findDevSources, readDevDesk } from '@/modules/hdw/api/dev-tasks';
import { ticketStatusTone } from '@/ui/ticket-status';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { ConfirmDialog } from '@/ui/components/ConfirmDialog';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { SectionTitle } from '@/ui/components/typography';
import { PROBLEM_STATUS_TONE } from '../problems/status-tone';
import { devLinkAction } from './actions';
import { deskHref, deskParams, readDesk, type Desk } from './desk';
import { StatusEditor, taskTone } from './StatusEditor';
import { TaskForm } from './TaskForm';

type Source = Awaited<ReturnType<typeof findDevSources>>[number];
const ref = (row: Source) => row.kind === 'ticket' ? formatTicketRef(row.number) : problemRef(row.number);

export async function TaskPanel({ staff, desk, task, after, find, source }: {
  staff: Awaited<ReturnType<typeof requireStaffActor>>; desk: Desk; task?: string; after?: string; find: string; source?: string;
}) {
  const t = await getTranslations('agent.devTasks.desk');
  const ticket = await getTranslations('agent.ticket.devTask');
  const problem = await getTranslations('agent.problems');
  const ts = await getTranslations('agent.queues.statuses');
  const canManage = isDevelopmentRole(staff.actor.staffRole);
  const detail = task ? await readDevDesk(staff, { devTaskId: task, after }) : null;
  if (task && !detail) return <Alert tone="danger">{t('errors.not_found')}</Alert>;
  if (!detail && !canManage) return null;
  const selected = detail?.task;
  const mode = devTrackerMode();
  const manual = mode === 'manual';
  const closed = selected && DEV_TASK_CLOSED.includes(selected.status);
  const canLink = canManage && (!selected || (!closed && selected.tracker === mode));
  const query = !selected && source ? source : find;
  const results = canLink && query ? await findDevSources(staff, { query }) : [];
  const choice = !selected && source ? results.find((row) => ref(row) === source && row.available && !row.linked) : undefined;
  const params = deskParams(desk);
  const back = params.toString();
  const sourceHint = (kind: Source['kind']) => kind === 'ticket' ? t('ticketHint') : t('problemHint');
  const rowInfo = (row: Source) => (
    <div className="min-w-0 flex-1 basis-56">
      <div className="flex flex-wrap items-center gap-2">
        <Link href={row.kind === 'ticket' ? ticketPath(row.number) : '/agent/problems/' + row.number} className="rounded-control font-semibold text-link hover:underline focus-visible:ring-2 focus-visible:ring-ring">{ref(row)}</Link>
        {row.kind === 'ticket' ? <StatusLabel tone={ticketStatusTone(row.status)}>{ts(row.status)}</StatusLabel>
          : <StatusLabel tone={PROBLEM_STATUS_TONE[row.status]}>{problem(`statuses.${row.status}`)}</StatusLabel>}
        {row.orgName && <span className="text-caption wrap-anywhere text-secondary-foreground">{row.orgName}</span>}
      </div>
      <p className="mt-1 text-sm wrap-anywhere">{row.title}</p>
    </div>
  );
  const confirm = (row: Source, unlink: boolean) => selected && (
    <ConfirmDialog action={devLinkAction} size="small" className="ms-auto self-center"
      tone={unlink ? 'danger' : 'primary'} triggerVariant={unlink ? 'ghost' : 'secondary'}
      fields={{ devTaskId: selected.devTaskId, source: ref(row), mode: unlink ? 'unlink' : 'link', back }}
      labels={{ open: unlink ? t('unlink') : t('link'), confirm: unlink ? t('unlink') : t('link'),
        title: t(unlink ? 'unlinkTitle' : 'linkTitle', { source: ref(row), ref: selected.externalId }),
        text: unlink ? t('unlinkHint') : sourceHint(row.kind), cancel: ticket('cancel'), close: ticket('close') }} />
  );
  return (
    <Card className="@container flex min-w-0 flex-col gap-4 p-4" data-testid="dev-panel">
      <div className="flex min-w-0 items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          {selected ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <a href={selected.url} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-full items-center gap-1 text-sm font-semibold wrap-anywhere text-link hover:underline">
                  {selected.externalId}<ExternalLink aria-hidden className="size-3.5 shrink-0" /><span className="sr-only">{ticket('external')}</span>
                </a>
                <StatusLabel tone={taskTone[selected.status]}>{ticket(`statuses.${selected.status}`)}</StatusLabel>
                {selected.version && <span className="text-caption wrap-anywhere">{ticket('version', { version: selected.version })}</span>}
              </div>
              <SectionTitle className="wrap-anywhere">{selected.title || ticket('title')}</SectionTitle>
            </>
          ) : <SectionTitle>{t('add')}</SectionTitle>}
        </div>
        <Link href={deskHref(desk)} className={buttonVariants({ size: 'small', variant: 'ghost' })} aria-label={ticket('close')}>
          <X aria-hidden className="size-4" /><span className="max-tablet:sr-only">{ticket('close')}</span>
        </Link>
      </div>
      <div className={selected ? 'grid min-w-0 gap-4 @3xl:grid-cols-2' : 'min-w-0'}>
        {selected && detail && (
          <section className="min-w-0">
            <SectionTitle size="sub">{t('related')}</SectionTitle>
            <ul className="divide-y divide-border" data-testid="dev-related">
              {detail.items.map((row) => (
                <li key={ref(row)} data-source={ref(row)} className="flex min-w-0 flex-wrap items-center gap-2 py-3 max-tablet:gap-y-1 max-tablet:py-2">
                  {rowInfo(row)}{canManage && confirm(row, true)}
                </li>
              ))}
            </ul>
            {!detail.items.length && <p className="my-2 text-sm text-secondary-foreground">{t('noLinks')}</p>}
            <div className="flex flex-wrap gap-3 text-sm text-link">
              {after && <Link href={deskHref(desk, { task })} className="hover:underline">{t('first')}</Link>}
              {detail.next && <Link href={deskHref(desk, { task, after: detail.next })} className="hover:underline">{t('next')}</Link>}
            </div>
            {canManage && selected.tracker === 'manual' && <StatusEditor item={selected} back={back} panel />}
            {selected.tracker === 'smartup' && <p className="text-caption text-secondary-foreground">{ticket('synced')}</p>}
          </section>
        )}
        {canLink ? (
          <section className="flex min-w-0 flex-col gap-3 self-start rounded-control bg-card-soft p-3">
            {choice ? (
              <TaskForm key={ref(choice)}>
                <input type="hidden" name="back" value={back} />
                <input type="hidden" name="source" value={ref(choice)} />
                <div className="flex flex-wrap items-center gap-2">
                  {rowInfo(choice)}
                  <Link className="text-sm text-link hover:underline" href={deskHref(desk, { create: '1', find })}>{t('another')}</Link>
                </div>
                <p className="text-sm text-secondary-foreground">{sourceHint(choice.kind)}</p>
                <div className="grid min-w-0 gap-3 @xl:grid-cols-[1fr_2fr]">
                  <div className="flex min-w-0 flex-col gap-1">
                    <Label htmlFor="dev-new-ref">{manual ? ticket('ref') : ticket('existingRef')}</Label>
                    <Input id="dev-new-ref" name="externalId" required={manual} maxLength={DEV_TASK_REF_MAX} autoComplete="off" placeholder={t('refExample')} />
                  </div>
                  {manual && <div className="flex min-w-0 flex-col gap-1">
                    <Label htmlFor="dev-new-url">{ticket('url')}</Label>
                    <Input id="dev-new-url" name="url" type="url" required maxLength={DEV_TASK_URL_MAX} placeholder={t('urlExample')} />
                  </div>}
                </div>
                {manual ? (
                  <div className="flex min-w-0 flex-col gap-1">
                    <Label htmlFor="dev-new-title">{ticket('taskTitle')}</Label>
                    <Input id="dev-new-title" name="title" required maxLength={DEV_TASK_TITLE_MAX} defaultValue={choice.title.slice(0, DEV_TASK_TITLE_MAX)} />
                    <p className="text-caption text-secondary-foreground">{t('manualHint')}</p>
                  </div>
                ) : <p className="text-caption text-secondary-foreground">{ticket('existingRefHint')} {choice.kind === 'ticket' ? ticket('apiText') : problem('devTask.apiText')}</p>}
                <SubmitButton className="self-start">{manual ? t('saveLink') : t('createLink')}</SubmitButton>
              </TaskForm>
            ) : (
              <>
                <form method="get" key={query} className="flex min-w-0 flex-col gap-2" role="search" aria-label={t('find')}>
                  {[...params].map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
                  <input type="hidden" name={task ? 'task' : 'create'} value={task ?? '1'} />
                  <Label htmlFor="dev-find">{selected ? t('addLink') : t('pick')}</Label>
                  <div className="flex min-w-0 gap-2">
                    <Input id="dev-find" name="find" type="search" required maxLength={DEV_TASK_QUERY_MAX} placeholder={t('sourcePlaceholder')} defaultValue={query} className="min-w-0 flex-1" />
                    <SubmitButton className="h-field"><Search aria-hidden className="size-4" /><span className="max-tablet:sr-only">{t('find')}</span></SubmitButton>
                  </div>
                </form>
                {!query && <p className="text-caption text-secondary-foreground">{t('findHint')}</p>}
                {query && !results.length && <p role="status" className="text-sm">{t('noSources')}</p>}
                {!!results.length && <ul className="divide-y divide-border" data-testid="dev-options">
                  {results.map((row) => (
                    <li key={ref(row)} data-source={ref(row)} className="flex min-w-0 flex-wrap items-center gap-2 py-2">
                      {rowInfo(row)}
                      {row.linked ? <Link className="text-sm wrap-anywhere text-link hover:underline" href={deskHref(readDesk({ q: row.linked }))}>{t('linkedTo', { ref: row.linked })}</Link>
                        : !row.available ? <span className="text-caption text-secondary-foreground">{row.kind === 'ticket' ? t('takeFirst') : t('closedProblem')}</span>
                        : selected ? confirm(row, false) : (
                          <Link href={deskHref(desk, { create: '1', find, source: ref(row) })} className={buttonVariants({ variant: 'secondary', size: 'small' })}>
                            {t('choose')}<ArrowRight aria-hidden className="size-4" />
                          </Link>
                        )}
                    </li>
                  ))}
                </ul>}
              </>
            )}
          </section>
        ) : selected && canManage && <p className="self-start rounded-control bg-card-soft p-3 text-sm text-secondary-foreground">{closed ? t('closedHint') : t('modeHint')}</p>}
      </div>
    </Card>
  );
}
