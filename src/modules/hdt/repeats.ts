export type RepeatOrigin = {
  mature: boolean;
  trusted: boolean;
  expired: boolean;
  reopened: boolean;
  repeats: number;
  pending: number;
};

// В числителе исходные решения. У одного решения может быть несколько повторных заявок.
export function repeatTotals(rows: RepeatOrigin[]) {
  const mature = rows.filter((r) => r.mature);
  const eligible = mature.filter((r) => r.trusted && !r.expired);
  return {
    available: !mature.some((r) => r.expired),
    mature: mature.length,
    eligible: eligible.length,
    fresh: rows.length - mature.length,
    unknown: mature.filter((r) => !r.trusted).length,
    reopened: mature.filter((r) => r.reopened).length,
    repeated: eligible.filter((r) => r.repeats > 0).length,
    tickets: eligible.reduce((n, r) => n + r.repeats, 0),
    awaiting: eligible.filter((r) => r.pending > 0).length,
  };
}
