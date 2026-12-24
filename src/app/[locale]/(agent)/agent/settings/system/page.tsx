import type { ReactNode } from 'react';
import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { localizedTitle } from '@/i18n/page-metadata';
import { Link } from '@/i18n/navigation';
import { systemStatus } from '@/modules/hdc/api';
import { outboxHealth } from '@/modules/hdn/api/outbox-health';
import { requireStaffActor } from '@/modules/hdu/api';
import { buttonVariants } from '@/ui/components/button';
import { Table, TableFrame, Td, Th, THead, Tr } from '@/ui/components/DataTable';
import { PageHeader } from '@/ui/components/PageHeader';
import { SectionCard } from '@/ui/components/SectionCard';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { settingsNav } from '../sections';

export const generateMetadata = localizedTitle('agent.settings.system.title');

/** Очередь стоит, если самая старая строка ждёт дольше 5 минут: тот же порог, что у сигналов ops.watch. */
const LAG_SEC = 300;
const minutes = (sec: number) => Math.floor(sec / 60);

// "Состояние системы" (план HDC2, 1.5; решение 0658): отметки, по которым портал шлёт сигналы дежурным. Только чтение.
export default async function SystemPage() {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const now = new Date();
  const [t, s, d, nav, status, outbox] = await Promise.all([getTranslations('agent'), getTranslations('agent.settings.system'), getDates(), settingsNav('system'), systemStatus(staff, now), outboxHealth(staff, now)]);
  const { worker, jobs, backups, hosts, search, alerts } = status;
  const state = (ok: boolean | null) => <StatusLabel tone={ok === null ? 'gray' : ok ? 'green' : 'danger'}>{s(ok === null ? 'unknown' : ok ? 'good' : 'bad')}</StatusLabel>;
  const block = (key: string, title: string, ok: boolean | null, children: ReactNode) => (
    <div data-health={key} data-ok={String(ok)} className="min-w-0">
      <SectionCard title={title} action={state(ok)} className="h-full">
        <div className="flex flex-col gap-2 text-sm">{children}</div>
      </SectionCard>
    </div>
  );
  const copy = (kind: 'dump' | 'base' | 'wal', at: Date | null) => (
    <p key={kind} className="flex flex-wrap items-center justify-between gap-2">
      <span>{s(`backups.${kind}`)}</span>
      <span className="flex flex-wrap items-center gap-2 text-secondary-foreground">
        {kind !== 'dump' && backups.archive.mode === 'off' ? s('backups.archiveOff') : at ? d.dateTime(at) : s('backups.never')}
        {backups.stale.includes(kind) && <StatusLabel tone="danger">{s('backups.stale')}</StatusLabel>}
      </span>
    </p>
  );
  const jobsOk = jobs.failed.length === 0 && jobs.oldestWaitSec <= LAG_SEC;
  const searchOk = search.queue === null ? search.provider === 'postgres' || null : search.queue.lagSec <= LAG_SEC && search.queue.dropped === 0;

  return (
    <>
      <PageHeader
        title={s('title')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: t('settings.title'), href: '/agent/settings' }, { label: s('title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
        action={<a href="?" className={buttonVariants({ variant: 'secondary' })}>{s('refresh')}</a>}
      />
      <SettingsLayout {...nav}>
        <p className="text-sm text-secondary-foreground">{s('intro', { at: d.dateTime(now) })}</p>
        <div className="grid gap-4 laptop:grid-cols-2">
          {block('worker', s('worker.title'), worker.ok, <p>{worker.beatOn ? s('worker.beat', { at: d.dateTime(worker.beatOn) }) : s('worker.none')}</p>)}
          {block('outbox', s('outbox.title'), outbox.failed === 0 && outbox.lagSec <= LAG_SEC, (
            <>
              <p>{s('outbox.queued', { count: outbox.queued })}</p>
              <p>{s('outbox.failed', { count: outbox.failed })}</p>
              {outbox.lagSec > LAG_SEC && <p>{s('outbox.lag', { minutes: minutes(outbox.lagSec) })}</p>}
              <Link href="/agent/settings/mail/queue" prefetch={false} className="self-start text-link underline-offset-2 hover:underline">{s('outbox.open')}</Link>
            </>
          ))}
          {block('backups', s('backups.title'), backups.stale.length === 0, (['dump', 'base', 'wal'] as const).map((kind) => copy(kind, kind === 'wal' ? backups.archive.lastArchivedOn : backups.latest[kind])))}
          {block('search', s('search.title'), searchOk, search.queue ? (
            <>
              <p>{s('search.queue', { count: search.queue.pending, minutes: minutes(search.queue.lagSec) })}</p>
              {search.queue.dropped > 0 && <p>{s('search.dropped', { count: search.queue.dropped })}</p>}
            </>
          ) : <p>{s('search.postgres')}</p>)}
          {block('jobs', s('jobs.title'), jobsOk, (
            <>
              <p>{s('jobs.waiting', { count: jobs.waiting })}</p>
              {jobs.oldestWaitSec > 60 && <p>{s('jobs.oldest', { minutes: minutes(jobs.oldestWaitSec) })}</p>}
              {jobs.failed.length === 0 && <p>{s('jobs.failedNone')}</p>}
            </>
          ))}
          {block('hosts', s('hosts.title'), hosts.length === 0 ? null : hosts.every((host) => host.ok), hosts.length === 0 ? <p>{s('hosts.none')}</p> : hosts.map((host) => (
            <div key={host.host} className="flex flex-col gap-1">
              <p className="flex flex-wrap items-center gap-2 font-medium wrap-anywhere"><span translate="no">{host.host}</span>{!host.ok && state(false)}</p>
              <p className="text-secondary-foreground tabular-nums">{s('hosts.disk')} {host.diskPct}%, {s('hosts.mem')} {host.memPct}%, {s('hosts.cpu')} {host.cpuPct}%</p>
              <p className="text-secondary-foreground">{s('hosts.marked', { at: d.dateTime(host.markedOn) })}</p>
            </div>
          )))}
        </div>
        {jobs.failed.length > 0 && (
          <TableFrame label={s('jobs.failedTitle')}>
            <Table>
              <THead><Tr><Th scope="col">{s('jobs.failedTitle')}</Th><Th scope="col" numeric>{s('jobs.count')}</Th><Th scope="col">{s('jobs.last')}</Th></Tr></THead>
              <tbody>
                {jobs.failed.map((job) => <Tr key={job.name}><Td><code translate="no">{job.name}</code></Td><Td numeric>{job.count}</Td><Td>{d.dateTime(job.lastOn)}</Td></Tr>)}
              </tbody>
            </Table>
          </TableFrame>
        )}
        <SectionCard title={s('alerts.title')}>
          {alerts.length === 0 ? <p className="text-sm">{s('alerts.none')}</p> : (
            <ul data-alerts="" className="flex flex-col divide-y divide-border text-sm">
              {alerts.map((alert) => (
                <li key={alert.code} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>{s.has(`codes.${alert.code}`) ? s(`codes.${alert.code}`) : <code translate="no">{alert.code}</code>}</span>
                  <span className="text-secondary-foreground">{d.dateTime(alert.sentOn)}</span>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </SettingsLayout>
    </>
  );
}
