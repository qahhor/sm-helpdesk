import { prepareClock } from './srch1-clock.mjs';

// Метрики клиента HTTP. Плановые старты не зависят от скорости ответа сервера.
function quantiles(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const at = p => sorted[Math.ceil(sorted.length * p / 100) - 1] ?? null;
  return { p50: at(50), p95: at(95), p99: at(99) };
}

// Время выдачи и возврата от начала серии. В spans начало отсчитывается от старта
// вызова. Считаем объединение интервалов: SQL может лежать внутри записи и транзакции.
/**
 * @typedef {{stage:string, fromMs:number, ms:number, pool?:string, connection?:number}} Span
 * @param {Span[]} spans
 * @param {number} startedMs
 * @param {number} serviceMs
 * @param {number} cutMs
 */
function timeline(spans, startedMs, serviceMs, cutMs) {
  const cut = cutMs - startedMs;
  const connections = new Map();
  let beforeMs = 0;
  let afterMs = 0;
  let last = 0;
  for (const span of spans.toSorted((a, b) => a.fromMs - b.fromMs)) {
    const { stage, fromMs, ms, pool, connection } = span;
    const from = Math.max(last, fromMs);
    const to = Math.min(serviceMs, fromMs + ms);
    if (to > from) {
      const split = Math.max(from, Math.min(cut, to));
      beforeMs += split - from;
      afterMs += to - split;
      last = to;
    }
    if (connection === undefined) continue;
    const key = pool + '/' + connection;
    if (stage === 'poolWait') connections.set(key, { pool, connection, requestedMs: startedMs + fromMs });
    if (stage === 'connectionHeld') {
      connections.set(key, { ...connections.get(key), pool, connection,
        grantedMs: startedMs + fromMs, releasedMs: startedMs + fromMs + ms });
    }
  }
  const active = spans.filter(s => s.fromMs <= cut && cut < s.fromMs + s.ms).map(s => s.stage);
  return { coveredMs: beforeMs + afterMs, beforeMs, afterMs, active, connections: [...connections.values()] };
}

// Время от начала серии. Входные вызовы в порядке плана, включая запоздавшие.
// Показываем только метрики, без тела HTTP, параметров поиска и ответа.
/**
 * @param {{i: number, due: number, started: number, finished: number, caseIndex?: number,
 *   stages?: Record<string, number>, spans?: Span[],
 *   kind?: string, error?: boolean, limited?: boolean, empty?: boolean, timeout?: boolean, invalid?: boolean,
 *   httpError?: boolean, transportError?: boolean, mismatch?: boolean, queries?: number, indexReason?: string}[]} samples
 * @param {number} start
 * @param {number} second
 * @param {number} planned
 * @param {number} useful
 * @param {boolean} [details]
 */
export function windowBoundary(samples, start, second, planned, useful, details = false) {
  const cut = start + second * 1000;
  const due = samples.filter(s => s.due < cut);
  const pending = due.filter(s => s.finished >= cut);
  const completed = samples.filter(s => s.finished < cut);
  const oldest = pending[0];
  const started = samples.filter(s => s.started < cut).length;
  // Отбираем по факту завершения, даже если запросы вернулись не по порядку.
  // Один и тот же долгий запрос может пересечь несколько границ.
  const describe = s => ({
    slot: s.i, caseIndex: s.caseIndex ?? s.i,
    dueMs: s.due - start, startedMs: s.started - start, finishedMs: s.finished - start,
    delayMs: Math.max(0, s.started - s.due), serviceMs: s.finished - s.started, afterMs: s.finished - cut,
    outcome: s.error || s.kind === 'error' ? 'error' : s.limited || s.kind === 'limited' ? 'limited' : s.empty ? 'empty' : 'useful',
    timeout: s.timeout, invalid: s.invalid, httpError: s.httpError, transportError: s.transportError,
    mismatch: s.mismatch, indexReason: s.indexReason, queries: s.queries, stages: s.stages, spans: s.spans,
    ...(s.spans && { timeline: timeline(s.spans, s.started - start, s.finished - s.started, cut - start) }),
  });
  const slots = details ? new Set(due.map(s => s.i)) : null;
  return {
    second, planned, started, completed: completed.length, useful,
    pending: pending.length, skipped: planned - due.length,
    notStarted: pending.filter(s => s.started >= cut).length,
    earlyStarts: samples.filter(s => s.due >= cut && s.started < cut).length,
    oldest: oldest ? {
      dueMs: oldest.due - start, startedMs: oldest.started - start, finishedMs: oldest.finished - start,
      delayMs: Math.max(0, oldest.started - oldest.due), serviceMs: oldest.finished - oldest.started,
      afterMs: oldest.finished - cut, stages: oldest.stages,
    } : null,
    ...(slots && {
      skippedSlots: Array.from({ length: planned }, (_, i) => i).filter(i => !slots.has(i)),
      crossing: pending.map(describe),
      preceding: completed.sort((a, b) => b.finished - a.finished).slice(0, 3).map(describe),
    }),
  };
}

function summarize(samples, { rps, seconds, count, parallel, details }) {
  const end = seconds * 1000;
  const useful = samples.filter(s => s.kind === 'useful');
  const latency = s => s.finished - s.started;
  const totals = {
    sent: samples.length, skipped: count - samples.length,
    useful: useful.length, empty: useful.filter(s => s.empty).length,
    limited: samples.filter(s => s.kind === 'limited').length, limited200: samples.filter(s => s.limited200).length,
    errors: samples.filter(s => s.kind === 'error').length, timeouts: samples.filter(s => s.timeout).length,
    invalid: samples.filter(s => s.invalid).length, httpErrors: samples.filter(s => s.httpError).length,
    transportErrors: samples.filter(s => s.transportError).length,
    ...quantiles(samples.map(latency)), usefulMs: quantiles(useful.map(latency)),
  };
  if (parallel) return totals;
  const completed = samples.filter(s => s.finished < end).length;
  const usefulInWindow = useful.filter(s => s.finished < end).length;
  const drainMs = Math.max(0, ...samples.map(s => s.finished - end));
  const backlog = [];
  const windowRps = [];
  const boundaries = [];
  // Как в tests/perf/suggest-load.ts, первые 5 секунд входят в общие счётчики, но не в установившийся темп.
  let previous = 0;
  for (let t = 5; t <= seconds; t += 5) {
    const done = useful.filter(s => s.finished < t * 1000).length;
    if (t > 5) windowRps.push((done - previous) / 5);
    previous = done;
    const boundary = windowBoundary(samples, 0, t, t * rps, done, details);
    boundaries.push(boundary);
    backlog.push(t * rps - boundary.completed);
  }
  return {
    ...totals, completed, tail: samples.length - completed, drainMs, usefulInWindow,
    scheduled: quantiles(samples.map(s => s.finished - s.due)),
    startDelay: quantiles(samples.map(s => s.started - s.due)),
    backlog, boundaries, windowRps, usefulRps: useful.length / (seconds + drainMs / 1000),
  };
}

export async function measureWindow(config, send) {
  const { count, rps, seconds, maxInFlight, parallel } = config;
  const clock = !parallel && !config.quotaProbe && process.env.SRCH1_CLOCK === 'worker'
    ? await prepareClock(count, rps) : null;
  const startedAt = new Date().toISOString();
  const start = performance.now();
  clock?.start(start);
  const elapsed = () => performance.now() - start;
  let active = 0;
  let peak = 0;
  async function attempt(i, due, started) {
    peak = Math.max(peak, ++active);
    const result = await send(i);
    active--;
    return { ...result, i, due, started, finished: elapsed() };
  }
  const samples = [];
  if (parallel) {
    // Отдельные измерения 1 и 8 одновременных вызовов, без цели по числу завершений в секунду.
    let next = 0;
    async function worker() {
      while (next < count) samples.push(await attempt(next++, null, elapsed()));
    }
    await Promise.all(Array.from({ length: parallel }, worker));
  } else {
    const pending = [];
    try {
      for (let i = 0; i < count; i++) {
        const due = i * 1000 / rps;
        if (clock) await clock.wait(i);
        else while (elapsed() < due) await new Promise(resolve => setTimeout(resolve, Math.ceil(due - elapsed())));
        if (config.quotaProbe && i === count - 1) {
          // Лишь после подтверждения всех 30 ответов можно проверить первую попытку сверх предела.
          const initial = await Promise.all(pending);
          if (initial.length === i && initial.every(s => s.kind === 'useful' && !s.mismatch) && elapsed() < 60_000) {
            pending.push(attempt(i, due, elapsed()));
          }
          break;
        }
        const started = elapsed();
        if (started >= seconds * 1000) break;
        if (active < maxInFlight) pending.push(attempt(i, due, started));
      }
      samples.push(...await Promise.all(pending));
    } finally {
      await clock?.close();
    }
  }
  return { samples, stats: { startedAt, peak, ...summarize(samples, config) } };
}
