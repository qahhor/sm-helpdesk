import 'server-only';
import type { Pool } from 'pg';
import { logEvent } from '@/lib/log';

// Замер ожидания пула соединений (план AU2, И4-3; аудит 16.12.2026, P2). Раз в секунду процесс смотрит, сколько
// запросов ждут свободного соединения, и раз в минуту пишет в журнал событие db.pool_wait с пиком, если кто-то ждал.
// Это цифра для решения о размере пулов и о PgBouncer: замер под нагрузкой идёт на staging. Сигнал дежурным не
// делается: пул каждого процесса виден только ему самому, а ops.watch работает в фоновом процессе.

const SAMPLE_MS = 1_000;
const FLUSH_MS = 60_000;

export type PoolStats = { totalCount: number; idleCount: number; waitingCount: number };
export type WatchedPool = { name: string; max: number; stats: () => PoolStats };
type Peak = { peakWaiting: number; peakBusy: number; busySamples: number; samples: number };

/** Замер по пулам, которые вернул list (пул ещё не создан: null). Журнал передаётся снаружи ради тестов. */
export function createPoolWatch(list: () => (WatchedPool | null)[], log: (event: string, fields: Record<string, unknown>) => void) {
  const peaks = new Map<string, Peak & { max: number }>();
  return {
    sample(): void {
      for (const pool of list()) {
        if (!pool) continue;
        const s = pool.stats();
        const busy = s.totalCount - s.idleCount;
        const peak = peaks.get(pool.name) ?? { max: pool.max, peakWaiting: 0, peakBusy: 0, busySamples: 0, samples: 0 };
        peak.peakWaiting = Math.max(peak.peakWaiting, s.waitingCount);
        peak.peakBusy = Math.max(peak.peakBusy, busy);
        if (busy >= pool.max) peak.busySamples += 1;
        peak.samples += 1;
        peaks.set(pool.name, peak);
      }
    },
    /** Пишет пик каждого пула, где кто-то ждал, и начинает новую минуту. Возвращает имена записанных пулов. */
    flush(): string[] {
      const written: string[] = [];
      for (const [name, p] of peaks) {
        if (p.peakWaiting > 0) {
          log('db.pool_wait', { pool: name, max: p.max, peakWaiting: p.peakWaiting, peakBusy: p.peakBusy, busySamples: p.busySamples, samples: p.samples });
          written.push(name);
        }
      }
      peaks.clear();
      return written;
    },
  };
}

function watched(name: string, pool: Pool | undefined): WatchedPool | null {
  if (!pool) return null;
  return { name, max: pool.options.max ?? 10, stats: () => ({ totalCount: pool.totalCount, idleCount: pool.idleCount, waitingCount: pool.waitingCount }) };
}

const shared = globalThis as typeof globalThis & { __hubAppPool?: Pool; __hubAuthPool?: Pool; __hubPoolWatch?: boolean };

/** Запускает замер в процессе один раз. Таймеры не держат процесс: остановка по SIGTERM не ждёт их. */
export function startPoolWatch(): void {
  if (shared.__hubPoolWatch) return;
  shared.__hubPoolWatch = true;
  const watch = createPoolWatch(
    () => [watched('app', shared.__hubAppPool), watched('auth', shared.__hubAuthPool)],
    (event, fields) => logEvent('warn', event, fields),
  );
  setInterval(() => watch.sample(), SAMPLE_MS).unref();
  setInterval(() => watch.flush(), FLUSH_MS).unref();
}
