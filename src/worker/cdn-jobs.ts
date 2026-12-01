import type { SystemActor } from '@/db/with-actor';
import { logEvent } from '@/lib/log';
import { type DrainResult, drainCdnPurges } from '@/modules/hdk/api/cdn';
import { raiseOpsAlert } from './ops-watch';

// Задача kb.cdn_purge фонового процесса (веха K3, задача Г1; решение 0233): раз в минуту отдаёт адреса из очереди
// hdk_cdn_purges реализации CdnPurger (Cloudflare или заглушка). Брошенные после пяти неудач строки дают сигнал
// дежурным cdn_purge_failed: страница в кеше при этом живёт до своего срока (5 минут). Частью модуля не является.

export async function runCdnPurgeJob(system: SystemActor, now: Date = new Date()): Promise<DrainResult> {
  const result = await drainCdnPurges(system, { now });
  if (result.failed > 0) logEvent('warn', 'cdn.purge_retry', { rows: result.failed, gaveUp: result.gaveUp });
  if (result.gaveUp > 0) await raiseOpsAlert(system, { code: 'cdn_purge_failed', count: result.gaveUp }, now);
  return result;
}
