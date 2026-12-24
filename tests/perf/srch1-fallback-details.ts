import { PerformanceObserver, type PerformanceEntry } from 'node:perf_hooks';
import type { measureCall } from './srch1-metrics';

type Sample = Pick<Awaited<ReturnType<typeof measureCall>>, 'started' | 'finished' | 'ms' | 'stages' | 'spans'>;
type Pause = { kind: 'gc' | 'timer'; start: number; ms: number };

// Задержка таймера может включать GC и вытеснение процесса. Это пересекающиеся
// наблюдения, как и длительности параллельных SQL-команд. Их нельзя складывать.
export function fallbackDetails(samples: Sample[], pauses: Pause[]) {
  if (samples.length !== 40) throw new Error('Ожидалось 40 попыток каждого режима');
  const calls = samples.map(({ started, finished, ms, stages, spans }, i) => {
    let gcMs = 0;
    let maxTimerLagMs = 0;
    for (const pause of pauses) {
      const overlap = Math.max(0, Math.min(finished, pause.start + pause.ms) - Math.max(started, pause.start));
      if (pause.kind === 'gc') gcMs += overlap;
      else maxTimerLagMs = Math.max(maxTimerLagMs, overlap);
    }
    const sql = spans?.filter(span => span.stage === 'sql');
    const connections = spans?.filter(span => span.stage === 'poolWait' || span.stage === 'connectionHeld');
    const batches = spans?.filter(span => span.stage === 'readBatch').length;
    const breakerChecks = spans?.filter(span => span.stage === 'breaker').length;
    // После listTicketRows остаются оформление строк, кодирование курсора
    // и возврат страницы до конца измеряемого вызова.
    const rows = spans?.find(span => span.stage === 'listTicketRows');
    const times: Record<string, number> = { ...stages };
    if (rows) times.clientPage = ms - (rows.fromMs + rows.ms);
    return { attempt: i + 1, started, finished, ms, stages: times, batches, breakerChecks, connections, sql, gcMs, maxTimerLagMs };
  });
  const slowest = calls.toSorted((a, b) => b.ms - a.ms).slice(0, 3).map(call => call.attempt);
  return { slowest, calls };
}

export function observePauses() {
  const pauses: Pause[] = [];
  function collect(entries: PerformanceEntry[]) {
    for (const entry of entries) pauses.push({ kind: 'gc', start: entry.startTime, ms: entry.duration });
  }
  const observer = new PerformanceObserver(list => collect(list.getEntries()));
  observer.observe({ entryTypes: ['gc'] });
  const interval = 5;
  let expected = performance.now() + interval;
  const tick = () => {
    const now = performance.now();
    if (now > expected) pauses.push({ kind: 'timer', start: expected, ms: now - expected });
    expected = now + interval;
  };
  const timer = setInterval(tick, interval);
  return () => {
    clearInterval(timer);
    tick();
    collect(observer.takeRecords());
    observer.disconnect();
    return pauses;
  };
}
