import { passes, usesProvider, type Summary, type Threshold } from './srch1-metrics';
import type { measureSuggestLoad } from './suggest-load';

type Load = Summary & Pick<Awaited<ReturnType<typeof measureSuggestLoad>>,
  'offeredRps' | 'seconds' | 'warmup' | 'useful' | 'completed' | 'usefulInWindow' |
  'drainMs' | 'scheduled' | 'backlog' | 'windowRps'>;

export type ConditionResult = { code: string; repeat: number; build: string; series?: string; run?: string; pass: boolean; queryBounds?: true } &
  ({ single: Summary; parallel: Summary } | { load: Load });

const client = { limit: 300, alarm: 600 };
const staff = { limit: 400, alarm: 800 };
const queue = { limit: 50, alarm: 200 };
const pairs: Record<string, Threshold | 'P05' | 'P02'> = {
  P01: client, P02: client, P03: client, P04: queue, P05: queue, P06: queue,
  P07: staff, P08: staff, P09: staff, P10: { limit: 500 }, P11: { limit: 500 },
  T01: { ...queue, indexed: true }, T02: { ...client, indexed: true }, T03: { ...staff, indexed: true },
  T04: { limit: 150, indexed: true }, T05: { limit: 500, indexed: true },
  F01: 'P05', F02: 'P02', F03: { limit: 500, indexed: 'fallback' },
};
const streams: Record<string, Threshold['indexed']> = { L01: false, L02: true, L03: 'fallback' };
const keys = [...Object.keys(pairs), ...Object.keys(streams)].flatMap(code => [code + '.1', code + '.2']);

function complete(s: Summary, count: number, indexed: Threshold['indexed']) {
  return s?.count === count && Number.isFinite(s.p95) && s.p95 >= 0
    && s.errors === 0 && s.limited === 0 && s.poolTimeouts === 0 && s.timeouts === 0 && s.unavailable === 0
    && usesProvider(s, indexed)
    && (indexed === true ? s.indexSuccesses >= count : s.indexSuccesses === 0)
    && s.indexFailures === (indexed === 'fallback' ? count : 0);
}

function valid(row: ConditionResult, unique: Map<string, ConditionResult>, requireMinimum: boolean) {
  if (row.pass !== true) return false;
  if (Object.hasOwn(streams, row.code)) {
    if (!('load' in row)) return false;
    const s = row.load;
    return !('shift' in s) && complete(s, 1000, streams[row.code]) && s.offeredRps === 50 && s.seconds === 20 && s.warmup === 5
      && s.useful === 1000 && s.p95 <= 500 && s.scheduled?.count === 1000
      && Number.isFinite(s.scheduled.p95) && s.scheduled.p95 >= 0 && s.scheduled.p95 <= 500
      && s.windowRps?.length === 3 && s.backlog?.length === 4
      && [0, 1, 2, 3].every(i => Number.isInteger(s.backlog[i]) && s.backlog[i] >= 0 && s.backlog[i] <= 250 * (i + 1))
      && [0, 1, 2].every(i => s.windowRps[i] >= 50 && s.windowRps[i] === (250 + s.backlog[i] - s.backlog[i + 1]) / 5)
      && s.completed === 1000 - s.backlog[3] && s.usefulInWindow === s.completed
      && Number.isFinite(s.drainMs) && s.drainMs >= 0;
  }
  if (!('single' in row)) return false;
  let threshold = pairs[row.code];
  if (typeof threshold === 'string') {
    const base = unique.get(threshold + '.' + row.repeat);
    if (!base || !('single' in base) || !complete(base.single, 40, false)) return false;
    threshold = { limit: base.single.p95 + 2, indexed: 'fallback' };
  }
  return [row.single, row.parallel].every(s => complete(s, 40, threshold.indexed))
    && passes(row.single, row.parallel, threshold, requireMinimum);
}

/** Пропуск и повтор ключа исключают его из зачёта. Порог отката вычисляем после сбора обоих повторов. */
export function checkConditions(rows: readonly ConditionResult[]) {
  const unique = new Map<string, ConditionResult>();
  const duplicates = new Set<string>();
  const failed = new Set<string>();
  // В историческом журнале обоих идентификаторов нет. Новые строки принимаем только из одного запуска.
  const first = rows[0];
  // Исторические серии хранили только максимум. Для новой серии обязательны обе границы во всех 38 парах.
  const requireMinimum = rows.some(r => r.queryBounds || ('single' in r
    ? r.single?.minQueries !== undefined || r.parallel?.minQueries !== undefined : r.load?.minQueries !== undefined));
  const sameRun = rows.every(r => r.build === first.build && r.series === first.series && r.run === first.run &&
    ((r.series === undefined && r.run === undefined) ||
      (typeof r.series === 'string' && r.series.trim() && typeof r.run === 'string' && r.run.trim())));
  for (const row of rows) {
    const key = row.code + '.' + row.repeat;
    if (!keys.includes(key) || !Number.isInteger(row.repeat)) failed.add(key);
    else if (unique.has(key)) duplicates.add(key);
    else unique.set(key, row);
  }
  const missing = keys.filter(key => !unique.has(key));
  for (const key of duplicates) unique.delete(key);
  let passed = 0;
  for (const key of keys) {
    const row = unique.get(key);
    if (!row) continue;
    if (sameRun && row.build?.trim() && valid(row, unique, requireMinimum)) passed++;
    else failed.add(key);
  }
  return { passed, missing, duplicates: [...duplicates], failed: [...failed], ok: passed === keys.length && !failed.size };
}
