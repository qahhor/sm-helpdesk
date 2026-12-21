import 'server-only';
import { sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { noticeSentSinceTx, notifyTx } from '@/modules/hdn/api/notifications';
import { localDay } from '../care-prevention';

// Только журнал выполнения двух заданий. Успех запуска не подтверждает наличие свежей выгрузки.
export async function careJobsTx(tx: Tx, now: Date) {
  const ready = (await tx.execute<{ ready: boolean }>(sql`
    select to_regclass('pgboss.job') is not null as ready`)).rows[0]?.ready;
  const rows = ready ? (await tx.execute<{ name: string; ok: string | null; failed: string | null }>(sql`
    select name, max(completed_on) filter (where state = 'completed') as ok,
      max(completed_on) filter (where state = 'failed') as failed
    from pgboss.job where name in ('care.evaluate','care.due')
      and state in ('completed','failed') group by name`)).rows : [];
  return (['care.evaluate', 'care.due'] as const).map((name) => {
    const job = rows.find((row) => row.name === name);
    const ok = job?.ok ? new Date(job.ok) : null;
    const failed = job?.failed ? new Date(job.failed) : null;
    const minutes = name === 'care.evaluate' ? 75 : 15;
    const status = failed && (!ok || failed > ok) ? 'failed' : !ok ? 'unknown'
      : +now - +ok > minutes * 60_000 ? 'late' : 'ok';
    return { name, ok, failed, status } as const;
  });
}

/** После утреннего срока загрузки один раз в день каждому администратору. */
export async function careDataAlertTx(tx: Tx, admins: string[], now: Date) {
  const day = localDay(now);
  if (!admins.length || +now < Date.parse(day + 'T08:50:00+05:00')) return;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'care.data.' + day}, 7718))`);
  for (const userId of admins) {
    if (await noticeSentSinceTx(tx, {
      userIds: [userId], kind: 'care_reminder', key: 'day', value: day, since: null,
    })) continue;
    await notifyTx(tx, { userId, kind: 'care_reminder', payload: { reason: 'care_data', day } });
  }
}
