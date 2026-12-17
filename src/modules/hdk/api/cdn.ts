import 'server-only';
import { type SystemActor, withActor } from '@/db/with-actor';
import { getEnv } from '@/env';
import { type CdnPurger, getCdnPurger } from '@/modules/hdc/api';
import { type DrainResult, finishPurgesTx, takePurgesTx } from '../core/cdn';
import { HdkError } from '../error';

// Модуль hdk, слой api: задача kb.cdn_purge (веха K3, задача Г1; решение 0233). Только система: очередь читает и
// отмечает система, строки кладут триггеры базы. Портал сам ничего не сбрасывает.

/** Строк очереди в одной транзакции: до 12 адресов на строку, без повторов обычно меньше; запрос Cloudflare до 100. */
export const CDN_PURGE_BATCH = 50;
/** Порций за запуск: расписание раз в минуту, предел Cloudflare 800 адресов в секунду на счёт Free. */
const ROUNDS = 10;

export type { DrainResult } from '../core/cdn';

/** Разбирает очередь порциями, пока она не опустеет или не кончится число порций. Итог суммой. */
export async function drainCdnPurges(actor: SystemActor, opts: { purger?: CdnPurger; base?: string; now?: Date; batch?: number } = {}): Promise<DrainResult> {
  if (actor?.type !== 'system') throw new HdkError('forbidden');
  const purger = opts.purger ?? getCdnPurger();
  const base = opts.base ?? getEnv().HUB_URL;
  const batch = Math.max(1, opts.batch ?? CDN_PURGE_BATCH);
  const total: DrainResult = { taken: 0, purged: 0, failed: 0, gaveUp: 0 };
  for (let round = 0; round < ROUNDS; round++) {
    const taken = await withActor(actor, (tx) => takePurgesTx(tx, batch, base, opts.now));
    if (!taken) break;
    // Запрос к Cloudflare вне транзакции: соединение пула и строки очереди не держатся на время запроса (М26).
    const result = await purger.purge(taken.urls);
    const done = await withActor(actor, (tx) => finishPurgesTx(tx, taken, result, opts.now));
    total.taken += done.taken;
    total.purged += done.purged;
    total.failed += done.failed;
    total.gaveUp += done.gaveUp;
    // Сбой: следующая порция упадёт так же, повтор в следующую минуту.
    if (done.taken < batch || done.failed > 0) break;
  }
  return total;
}
