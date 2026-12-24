import { beforeEach, expect, test } from 'vitest';
import { beatWorker, claimOpsAlert, markBackup, markHost, systemStatus } from '@/modules/hdc/api';
import { outboxHealth } from '@/modules/hdn/api/outbox-health';
import { staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';

// Экран "Состояние системы" (план HDC2, 1.5): только чтение отметок и очередей, только администратору.

const SYSTEM = { type: 'system', job: 'test' } as const;
const NOW = new Date();
const ago = (min: number) => new Date(NOW.getTime() - min * 60_000);
let admin: Awaited<ReturnType<typeof staffWithRole>>;
beforeEach(async () => {
  admin = await staffWithRole('admin');
  for (const table of ['hdc_ops_heartbeats', 'hdc_ops_backups', 'hdc_ops_host_marks', 'hdc_ops_alerts']) await pools.root.query(`delete from ${table}`);
});

test('отметок нет: процесс не отвечает, копии устарели, серверов нет', async () => {
  const status = await systemStatus(staffCtx(admin), NOW);
  expect(status.worker).toEqual({ ok: false, beatOn: null });
  expect(status.backups.stale).toContain('dump');
  expect(status.hosts).toEqual([]);
  expect(status.alerts).toEqual([]);
  expect(status.jobs).toEqual({ waiting: 0, oldestWaitSec: 0, failed: [] });
});

test('свежие отметки, очереди и последние сигналы', async () => {
  await beatWorker(SYSTEM, ago(1));
  await markBackup(SYSTEM, { kind: 'dump' }, ago(60));
  await markHost(SYSTEM, { host: 'hub-1', diskPct: 85, memPct: 40, cpuPct: 5, at: ago(2) });
  await markHost(SYSTEM, { host: 'hub-2', diskPct: 10, memPct: 40, cpuPct: 5, at: ago(40) });
  await claimOpsAlert(SYSTEM, 'jobs_failed', ago(30));
  const job = (state: string, start: number, done: number | null) =>
    pools.root.query(`insert into pgboss.job (name, state, start_after, created_on, completed_on) values ('kb.index', $1, $2, $2, $3)`, [state, ago(start), done === null ? null : ago(done)]);
  await job('created', 10, null);
  await job('failed', 30, 20);
  await job('failed', 60 * 30, 60 * 29);
  const status = await systemStatus(staffCtx(admin), NOW);
  expect(status.worker).toEqual({ ok: true, beatOn: ago(1) });
  expect(status.backups.stale).not.toContain('dump');
  expect(status.backups.latest.dump).toEqual(ago(60));
  expect(status.hosts.map(({ host, ok }) => [host, ok])).toEqual([['hub-1', false], ['hub-2', false]]);
  expect(status.alerts).toEqual([{ code: 'jobs_failed', sentOn: ago(30) }]);
  expect(status.jobs.waiting).toBe(1);
  expect(status.jobs.oldestWaitSec).toBeGreaterThanOrEqual(599);
  // Упавшие старше суток не показываются: о них уже был сигнал.
  expect(status.jobs.failed).toEqual([{ name: 'kb.index', count: 1, lastOn: ago(20) }]);
});

test('остальным ролям отказ', async () => {
  for (const role of ['care', 'agent_l1', 'product'] as const) {
    const ctx = staffCtx(await staffWithRole(role));
    await expect(systemStatus(ctx, NOW)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(outboxHealth(ctx, NOW)).rejects.toMatchObject({ code: 'forbidden' });
  }
  expect(await outboxHealth(staffCtx(admin), NOW)).toEqual({ queued: 0, failed: 0, lagSec: 0 });
});
