import { QUERIES } from '../fixtures/srch1-examples';
import type { Locale } from '@/i18n/locales';
import type { Breaker } from '@/modules/hdc/search/breaker';
import { windowBoundary } from '../../scripts/load/srch1-window.mjs';
import { prepareClock } from '../../scripts/load/srch1-clock.mjs';
import type { SearchHit, SearchQuery } from '@/modules/hdk/core/search';
import { isListedType, SEMANTIC_STRONG_DISTANCE } from '@/modules/hdk/pref';
import { isConfident, rankHits } from '@/modules/hdk/ranking';
import { measureCall, quantiles, summarize, type Threshold, usesProvider } from './srch1-metrics';

export { QUERIES, suggestionCase } from '../fixtures/srch1-examples';

/** Парная синтетика без точной сигнатуры. В сводку идут только счётчики.
 * Для SQL без ответа Typesense различаем ту же статью на том же языке, на другом или её отсутствие. */
export function compareSuggestions(locales: readonly Locale[], sql: SearchHit[], ts: SearchHit[], words: NonNullable<SearchQuery['words']>,
  sources?: readonly { indexRank?: number | null; wordRank: number | null }[], queryText = '') {
  const candidates = (hits: SearchHit[]) => hits.filter(hit => isListedType(hit.type));
  const pg = candidates(sql);
  const index = candidates(ts);
  const top = (hits: SearchHit[]) => rankHits(hits, { exact: null, moduleId: null, locales, queryText });
  const a = top(pg);
  const b = top(index);
  const sqlOnly = a.length > 0 && !b.length;
  const tsOnly = b.length > 0 && !a.length;
  const both = !!a.length && !!b.length;
  const missingParts = [...a, ...b].some(item => !Number.isInteger(item.part) || item.part! < 0);
  const shared = a.flatMap(left => b.filter(right => right.articleId === left.articleId).map(right => ({ left, right })));
  const idMismatch = both && (shared.length !== a.length || shared.length !== b.length);
  const orderMismatch = both && !idMismatch && a.some((item, i) => item.articleId !== b[i]?.articleId);
  const localeMismatch = shared.some(({ left, right }) => left.locale !== right.locale);
  const partMismatch = shared.some(({ left, right }) => left.locale === right.locale && left.part !== right.part);
  const sameTop = !sqlOnly && !tsOnly && !missingParts && !idMismatch && !orderMismatch && !localeMismatch && !partMismatch;
  const retained = sqlOnly && a.some(item => index.some(hit => item.articleId === hit.articleId && item.locale === hit.locale));
  const otherLocale = sqlOnly && !retained && a.some(item => index.some(hit => item.articleId === hit.articleId));
  const lexicalPair = (hit: SearchHit) => hit.lists === 2 && hit.distance === null && !hit.allWords;
  const allWords = (hit: SearchHit) => hit.allWords && hit.lists === 1 && (hit.distance === null || hit.distance > SEMANTIC_STRONG_DISTANCE);
  // SQL объединяет части перевода и возвращает лучшую часть из словесного или смыслового списка.
  // По ней нельзя проверить каждую исходную часть. Считаем потери среди уникальных переводов за вызов.
  const missing = new Set(words.map(w => `${w.refId}_${w.locale}`));
  const tsTranslations = missing.size;
  let displaced = 0;
  for (const [i, hit] of ts.entries()) {
    if (!isListedType(hit.type)) continue;
    const source = sources?.[i];
    if (source?.indexRank != null && source.wordRank === null) displaced++;
    if (source?.indexRank != null || hit.lists > Number(hit.distance !== null)) missing.delete(`${hit.articleId}_${hit.locale}`);
  }
  return {
    count: 1, sqlCandidates: pg.length, tsCandidates: index.length, tsWords: words.length,
    sameTop: +sameTop, missingParts: +missingParts, idMismatch: +idMismatch, orderMismatch: +orderMismatch,
    localeMismatch: +localeMismatch, partMismatch: +partMismatch,
    tsTranslations, dropped: missing.size, displaced,
    sqlEmpty: +!a.length, tsEmpty: +!b.length, sqlOnly: +sqlOnly, tsOnly: +tsOnly,
    sqlLexicalPair: +(sqlOnly && pg.filter(isConfident).every(lexicalPair)), tsAllWords: +(tsOnly && index.filter(isConfident).every(allWords)),
    retained: +retained, otherLocale: +otherLocale, absent: +(sqlOnly && !retained && !otherLocale),
    tsNoCandidates: +(!index.length && !words.length), tsFiltered: +(!index.length && !!words.length),
    tsBelowThreshold: +(!!index.length && !b.length), sqlBelowThreshold: +(!!pg.length && !a.length),
    sqlStrongVector: +pg.some(h => h.distance !== null && h.distance <= SEMANTIC_STRONG_DISTANCE),
    tsStrongVector: +index.some(h => h.distance !== null && h.distance <= SEMANTIC_STRONG_DISTANCE),
  };
}

type Suggest = (i: number) => Promise<{ items: unknown[]; limited: boolean }>;

const checkpoints = [5, 10, 15, 20] as const;
const warmup = checkpoints[0];
const seconds = checkpoints.at(-1)!;
const limit = 500;

/** Два последовательных прохода. В диагностике сохраняем состояние сразу после каждой попытки. */
export async function measureSuggestWarmup(call: (index: number) => Promise<unknown>, breaker?: Breaker) {
  const samples = [];
  const attempts = [];
  for (let i = 0; i < QUERIES.length * 2; i++) {
    const sample = await measureCall(() => call(i));
    samples.push(sample);
    if (breaker) attempts.push({ reason: sample.indexReason, state: breaker.state(), ms: sample.ms, stages: sample.stages });
  }
  const diagnostic = breaker ? {
    attempts,
    pass: attempts.length === 16 && attempts.every(({ reason, state }, i) =>
      reason === (i < 5 ? 'unreachable' : 'breaker_open') && state.open === (i >= 4)),
  } : undefined;
  return { ...summarize(samples), diagnostic };
}

/** FR-SOL-14. План отправки независим от завершений. Все попытки дожидаются исхода,
 * даже после отказов и окончания измерительного окна. */
export async function measureSuggestLoad(call: Suggest, offeredRps: number, indexed: Threshold['indexed'],
  observe?: { start(at: number): void; call(elapsed: number, stages?: Record<string, number>): void }) {
  const details = process.env.PERF_SUGGEST_DETAILS === '1';
  const count = offeredRps * seconds;
  const shift = Number(process.env.PERF_SUGGEST_SHIFT ?? 0);
  if (!Number.isInteger(shift) || shift < 0 || shift >= 1000 || (shift && (!details || count !== 1000))) {
    throw new Error('PERF_SUGGEST_SHIFT от 1 до 999 допустим только в диагностике 1000 попыток');
  }
  let active = 0;
  let peak = 0;
  const clock = process.env.SRCH1_CLOCK === 'worker' ? await prepareClock(count, offeredRps) : null;
  const start = performance.now();
  clock?.start(start);
  observe?.start(start);
  const end = start + seconds * 1000;
  const samples = await Promise.all(Array.from({ length: count }, async (_, i) => {
    const due = start + i * 1000 / offeredRps;
    // Клиент, язык, шаблон и окончание определяются одним исходным номером.
    const caseIndex = (i + shift) % count;
    if (clock) await clock.wait(i);
    else do {
      await new Promise(resolve => setTimeout(resolve, Math.max(0, Math.ceil(due - performance.now()))));
    } while (performance.now() < due);
    peak = Math.max(peak, ++active);
    const sample = await measureCall(() => call(caseIndex), details);
    active--;
    return { ...sample, due, i, caseIndex };
  })).finally(() => clock?.close());
  const stats = summarize(samples);
  // В подсказке один пакет. Все причины считаем, первые отдельные сбои показываем
  // с разбивкой времени вызова. Открытый выключатель учитываем в общей статистике.
  const failed = samples.filter(s => s.indexReason);
  const indexReasons = Object.fromEntries(Object.entries(Object.groupBy(failed, s => s.indexReason!))
    .map(([reason, calls]) => [reason, calls!.length]));
  const indexIncidents = failed.filter(s => s.indexReason !== 'breaker_open').slice(0, 10).map(s => ({
    reason: s.indexReason, dueMs: s.due - start, startedMs: s.started - start, finishedMs: s.finished - start, stages: s.stages,
  }));
  if (observe) for (const s of samples) observe.call(s.started - start, s.stages);
  const useful = samples.filter(s => !s.error && !s.limited);
  // По одной сумме на вызов, включая нули. Удержание и запись могут пересекаться.
  const outcome = (empty: boolean) => {
    const rows = useful.filter(s => !!s.empty === empty);
    if (!rows.length) return null;
    // Проверка сессии до и после блокировки может дать два UPDATE даже
    // без вставки. Квоты между ступенями сохраняем, попытку INSERT видим в SQL.
    const misses = (insert: boolean) => {
      const times = rows.filter(s => !!s.spans?.some(span => span.stage === 'missInsert') === insert)
        .map(s => s.stages?.noteSuggestOutcome ?? 0);
      return times.length ? quantiles(times) : null;
    };
    return {
      ...(empty && { withInsert: misses(true), withoutInsert: misses(false) }),
      service: quantiles(rows.map(s => s.finished - s.started)),
      poolWait: quantiles(rows.map(s => s.stages?.poolWait ?? 0)),
      connectionHeld: quantiles(rows.map(s => s.stages?.connectionHeld ?? 0)),
      outcome: quantiles(rows.map(s => (s.stages?.noteShown ?? 0) + (s.stages?.noteSuggestOutcome ?? 0))),
    };
  };
  const usefulDone = checkpoints.map(t => useful.filter(s => s.finished < start + t * 1000).length);
  const usefulInWindow = usefulDone.at(-1)!;
  const completed = samples.filter(s => s.finished < end).length;
  const drainMs = Math.max(0, ...samples.map(s => s.finished - end));
  // Учитываем завершения, включая вызовы из предыдущего окна. Постоянный остаток допустим,
  // а разбор очереди при разгоне не должен скрывать рост в одном из следующих окон.
  const steadyRps = (usefulInWindow - usefulDone[0]!) / (seconds - warmup);
  const windowRps = checkpoints.slice(1).map((t, i) => (usefulDone[i + 1]! - usefulDone[i]!) / (t - checkpoints[i]!));
  const scheduled = quantiles(samples.map(s => s.finished - s.due));
  const delays = samples.map(s => Math.max(0, s.started - s.due));
  const boundaries = checkpoints.map((second, i) => windowBoundary(samples, start, second, second * offeredRps, usefulDone[i]!, details));
  const backlog = boundaries.map(b => b.planned - b.completed);
  const pass = !details && !shift && stats.p95 <= limit && scheduled.p95 <= limit && windowRps.every(rate => rate >= offeredRps)
    && useful.length === samples.length && !stats.poolTimeouts && usesProvider(stats, indexed);
  // Одни и те же случаи после сдвига могут оказаться далеко от границы.
  // Сравниваем обслуживание их шаблонов по плановым окнам, не меняя зачёт по завершениям.
  const controls = details && count === 1000 ? [747, 748, 749].map(caseIndex => {
    const s = samples[(caseIndex + count - shift) % count]!;
    const template = caseIndex % QUERIES.length;
    const windows = checkpoints.map(second => {
      const rows = samples.filter(row => row.caseIndex % QUERIES.length === template
        && row.i >= (second - 5) * offeredRps && row.i < second * offeredRps);
      return { second, ...quantiles(rows.map(row => row.finished - row.started)) };
    });
    return {
      slot: s.i, caseIndex, group: template + 1, dueMs: s.due - start, startedMs: s.started - start,
      finishedMs: s.finished - start, delayMs: s.started - s.due, serviceMs: s.finished - s.started,
      error: s.error, limited: s.limited, empty: s.empty, stages: s.stages, spans: s.spans, windows,
    };
  }) : undefined;
  return {
    ...(details && { shift, controls, byOutcome: { shown: outcome(false), empty: outcome(true) },
      networkTrips: samples.reduce((n, row) => n + (row.stages?.networkTrips ?? 0), 0) }),
    ...stats, indexReasons, indexIncidents, offeredRps, seconds, warmup, limit, peak, scheduled, startDelay: quantiles(delays),
    maxStartDelayMs: Math.max(...delays), completed, tail: stats.count - completed, drainMs, backlog, boundaries,
    useful: useful.length, usefulInWindow, steadyRps, windowRps, usefulRps: useful.length / (seconds + drainMs / 1000), pass,
  };
}
