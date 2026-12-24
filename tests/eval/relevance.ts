import { EVAL_LOCALES, TOP, type EvalCase, type EvalLocale } from './score';

// В наборе 15.4 у каждого ref одна публикация. В SRCH1 сравниваем также язык и часть.
type Answer = string | { ref: string; locale: EvalLocale; part: number | null };
export type RelevanceCase = {
  query: string;
  locale: EvalLocale;
  context: string;
  acceptable: readonly Answer[];
  preferred: Answer | null;
  noSolution: boolean;
  shown: readonly Answer[];
  count?: number;
};

const key = (a: Answer) => JSON.stringify(typeof a === 'string' ? a : [a.ref, a.locale, a.part]);
const rate = (n: number, total: number) => total ? n / total : null;

/** Только размеченные случаи. Поставщик и идентификаторы попыток в оценку не входят. */
export function scoreRelevance(cases: readonly RelevanceCase[]) {
  const groups = new Map<string, {
    label: string; locale: EvalLocale; noSolution: boolean; count: number;
    first: number; preferred: number; found: number; reciprocal: number; falseShows: number;
  }>();
  for (const row of cases) {
    const count = row.count ?? 1;
    if (!Number.isSafeInteger(count) || count <= 0 || !EVAL_LOCALES.includes(row.locale) ||
        !Array.isArray(row.acceptable) || row.noSolution !== (row.acceptable.length === 0) ||
        row.noSolution !== (row.preferred === null)) throw new Error('Неполная разметка или неверная частота');
    const allowed = new Set(row.acceptable.map(key));
    const preferred = row.preferred === null ? null : key(row.preferred);
    if (preferred !== null && !allowed.has(preferred)) throw new Error('Первый ответ вне списка допустимых');
    const id = JSON.stringify([row.locale, row.query, row.context]);
    const label = JSON.stringify([preferred, [...allowed].sort()]);
    // Ключ случая не зависит от выдачи. Каждую тройку оцениваем отдельно с её кратностью.
    const group = groups.get(id) ?? {
      label, locale: row.locale, noSolution: row.noSolution, count: 0,
      first: 0, preferred: 0, found: 0, reciprocal: 0, falseShows: 0,
    };
    if (group.label !== label) throw new Error('Противоречивая разметка одного запроса');
    groups.set(id, group);
    group.count += count;
    const shown = row.shown.slice(0, TOP).map(key);
    if (row.noSolution) {
      if (shown.length) group.falseShows += count;
      continue;
    }
    const rank = 1 + shown.findIndex(a => allowed.has(a));
    if (shown[0] === preferred) group.preferred += count;
    if (rank === 1) group.first += count;
    if (rank) {
      group.found += count;
      group.reciprocal += count / rank;
    }
  }

  function measure(weighted: boolean, locale?: EvalLocale) {
    let positives = 0, negatives = 0, first = 0, preferred = 0, found = 0, reciprocal = 0, falseShows = 0;
    for (const group of groups.values()) {
      if (locale && group.locale !== locale) continue;
      // В срезе по случаям берём среднее каждого запроса, в срезе по попыткам учитываем все повторы.
      const divisor = weighted ? 1 : group.count;
      const n = weighted ? group.count : 1;
      if (group.noSolution) {
        negatives += n;
        falseShows += group.falseShows / divisor;
        continue;
      }
      positives += n;
      preferred += group.preferred / divisor;
      first += group.first / divisor;
      found += group.found / divisor;
      reciprocal += group.reciprocal / divisor;
    }
    return { positives, negatives, hit1: rate(first, positives), preferred1: rate(preferred, positives),
      hit3: rate(found, positives), mrr3: rate(reciprocal, positives), falseShow: rate(falseShows, negatives) };
  }
  const breakdown = (weighted: boolean) => ({
    all: measure(weighted), ru: measure(weighted, 'ru'), uz: measure(weighted, 'uz'), en: measure(weighted, 'en'),
  });
  return { unique: breakdown(false), attempts: breakdown(true) };
}

/** Только агрегаты, включая режим EVAL_STRICT. Текст и ссылки закрытого набора не печатаются. */
export function formatRelevance(cases: readonly EvalCase[]): string[] {
  const scores = scoreRelevance(cases.map(({ query: q, shown }) => ({
    query: q.query, locale: q.locale, context: 'eval', acceptable: q.expected === null ? [] : [q.expected],
    preferred: q.expected, noSolution: q.expected === null, shown,
  })));
  const value = (v: number | null) => v === null ? '-' : v.toFixed(4);
  return (['unique', 'attempts'] as const).flatMap(mode =>
    (['all', ...EVAL_LOCALES] as const).map(locale => {
      const s = scores[mode][locale];
      return [mode === 'unique' ? 'Случаи' : 'Попытки', locale, 'с решением', s.positives, 'Hit@1', value(s.hit1),
        'Hit@3', value(s.hit3), 'MRR@3', value(s.mrr3), 'без решения', s.negatives, 'ложные показы', value(s.falseShow)].join(' ');
    }));
}
