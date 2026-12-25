import 'server-only';
import { desc, gt, sql } from 'drizzle-orm';
import { withActor } from '@/db/with-actor';
import { env } from '@/env';
import { HdcError } from './error';
import { type ArchiveState, archiveState } from './ops-alerts';
import { HOST_MARK_STALE_MIN, HOST_PRESSURE_PCT, type HostMark, latestBackups, type LatestBackups, latestHostMarks, staleBackupKinds, type StaleBackupKind, WORKER_STALE_SEC, workerBeatOn } from './ops-status';
import { opsAlerts } from './schema';
import { searchQueueState } from './search/sync';
import { adminGuards, type StaffContext } from './staff-session';

// Экран "Состояние системы" (план HDC2, 1.5; решение 0658): те же отметки и очереди, по которым ops.watch шлёт сигналы
// дежурным. Только чтение и только администратору. Данных клиентов, адресов и ключей здесь нет.

const SYSTEM = { type: 'system', job: 'ops.status', wide: 'portal' } as const;
const { requireAdmin } = adminGuards(HdcError);
const DAY_MS = 86_400_000;
/** Сигналы старше недели на экране не показываются. */
const ALERTS_DAYS = 7;

export type JobsHealth = { waiting: number; oldestWaitSec: number; failed: { name: string; count: number; lastOn: Date }[] };
export type SystemStatus = {
  worker: { ok: boolean; beatOn: Date | null };
  jobs: JobsHealth;
  backups: { latest: LatestBackups; archive: ArchiveState; stale: StaleBackupKind[] };
  hosts: (HostMark & { ok: boolean })[];
  search: { provider: string; queue: { pending: number; dropped: number; lagSec: number } | null };
  alerts: { code: string; sentOn: Date }[];
};

/** Очередь pg-boss: сколько задач ждут, сколько ждёт самая старая и что не выполнено за сутки. */
async function jobsHealth(now: Date): Promise<JobsHealth> {
  return withActor(SYSTEM, async (tx) => {
    const waiting = await tx.execute<{ n: number; oldest: string | null }>(
      sql`select count(*)::int as n, min(start_after)::text as oldest from pgboss.job where state in ('created', 'retry') and start_after <= ${now}`,
    );
    const failed = await tx.execute<{ name: string; n: number; last: string }>(
      sql`select name, count(*)::int as n, max(completed_on)::text as last from pgboss.job where state = 'failed' and completed_on > ${new Date(now.getTime() - DAY_MS)} group by name order by n desc, name limit 20`,
    );
    const row = waiting.rows[0];
    return {
      waiting: row?.n ?? 0,
      oldestWaitSec: row?.oldest ? Math.max(0, Math.floor((now.getTime() - new Date(row.oldest).getTime()) / 1000)) : 0,
      failed: failed.rows.map((item) => ({ name: item.name, count: item.n, lastOn: new Date(item.last) })),
    };
  });
}

export async function systemStatus(ctx: StaffContext, now: Date = new Date()): Promise<SystemStatus> {
  requireAdmin(ctx);
  const [beatOn, jobs, latest, archive, hosts, queue, alerts] = await Promise.all([
    workerBeatOn(),
    jobsHealth(now),
    latestBackups(SYSTEM),
    archiveState(SYSTEM),
    latestHostMarks(SYSTEM),
    env.SEARCH_PROVIDER === 'typesense' ? searchQueueState(SYSTEM, now) : null,
    withActor(SYSTEM, (tx) =>
      tx.select({ code: opsAlerts.code, sentOn: opsAlerts.lastSentOn }).from(opsAlerts).where(gt(opsAlerts.lastSentOn, new Date(now.getTime() - ALERTS_DAYS * DAY_MS))).orderBy(desc(opsAlerts.lastSentOn)),
    ),
  ]);
  return {
    worker: { ok: beatOn !== null && now.getTime() - beatOn.getTime() <= WORKER_STALE_SEC * 1000, beatOn },
    jobs,
    backups: { latest, archive, stale: staleBackupKinds(latest, archive, now) },
    hosts: hosts.map((mark) => ({
      ...mark,
      ok: now.getTime() - mark.markedOn.getTime() <= HOST_MARK_STALE_MIN * 60_000 && Math.max(mark.diskPct, mark.memPct, mark.cpuPct) < HOST_PRESSURE_PCT,
    })),
    search: { provider: env.SEARCH_PROVIDER, queue },
    alerts,
  };
}
