import { repeatTotals, type RepeatOrigin } from './repeats';

export type Channel = 'staff' | 'opened' | 'tez';
export type Observation = RepeatOrigin & {
  ticket: string; number: string; language: string; module: string | null; kind: string; tez: boolean;
  links: { number: number; channels: Channel[] }[]; unverified: boolean;
  following: { number: string; confirmed: boolean }[];
};

export function groupByKey<K>(rows: Observation[], key: (r: Observation) => K) {
  const map = new Map<K, Observation[]>();
  for (const r of rows) {
    const k = key(r);
    if (!map.has(k)) map.set(k, []);
    map.get(k)!.push(r);
  }
  return map;
}

export const gapKey = (r: Observation) => (r.module ?? 'none') + '/' + r.language;
export const withoutLink = (r: Observation) => !r.links.length && !r.unverified;
const rank = (a: { stats: ReturnType<typeof repeatTotals> }, b: typeof a) =>
  b.stats.repeated - a.stats.repeated || b.stats.awaiting - a.stats.awaiting || b.stats.eligible - a.stats.eligible;

export function knowledgeGroups(rows: Observation[]) {
  const linked = rows.filter(r => r.links.length);
  const without = rows.filter(withoutLink);
  const byArticle = new Map<number, Observation[]>();
  for (const r of linked) {
    for (const { number } of r.links) {
      if (!byArticle.has(number)) byArticle.set(number, []);
      byArticle.get(number)!.push(r);
    }
  }
  return {
    all: repeatTotals(rows), linked: repeatTotals(linked), without: repeatTotals(without),
    unverified: rows.length - linked.length - without.length,
    articles: [...byArticle].map(([number, list]) => ({ number, stats: repeatTotals(list), list })).sort(rank),
    gaps: [...groupByKey(without, gapKey)].map(([key, list]) => ({
      key, module: list[0]!.module, language: list[0]!.language, stats: repeatTotals(list), list,
    })).sort(rank),
  };
}

// Прямая стандартизация по составу решений со статьями. В каждом слое сравниваем только
// завершённые окна. Контрольная доля получает вес числа решений со статьями в этом слое.
export function compareKnowledge(rows: Observation[]) {
  const known = rows.filter(r => r.mature && r.trusted && !r.expired);
  const strata = groupByKey(known, r => [gapKey(r), r.kind, r.tez].join('/'));
  let matched = 0, base = 0, groups = 0, actual = 0, expected = 0;
  let tickets = 0, expectedTickets = 0;
  const linked = known.filter(r => r.links.length).length;
  const blocked = rows.some(r => r.mature && (r.expired || !r.trusted || r.pending > 0));
  for (const group of strata.values()) {
    const used = group.filter(r => r.links.length);
    const control = group.filter(withoutLink);
    if (!used.length || !control.length) continue;
    groups++;
    matched += used.length;
    base += control.length;
    actual += used.filter(r => r.repeats > 0).length;
    tickets += used.reduce((total,r) => total + r.repeats,0);
    expectedTickets += used.length * control.reduce((total,r) => total + r.repeats,0) / control.length;
    expected += used.length * control.filter(r => r.repeats > 0).length / control.length;
  }
  const available = matched > 0 && !blocked;
  return {
    groups, linked, matched, base, blocked,
    tickets: available ? tickets : null,
    expectedTickets: available ? expectedTickets : null,
    rate: available ? 100 * actual / matched : null,
    reference: available ? 100 * expected / matched : null,
    points: available ? 100 * (actual - expected) / matched : null,
  };
}
