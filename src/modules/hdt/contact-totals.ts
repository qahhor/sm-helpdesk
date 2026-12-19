type Task = { status: string; initialDueOn: Date; finishedOn: Date | null };
type Attempt = { reached: boolean; verified: boolean };
type Grade = { status: string; score: number | null };

export function percent(value: number, total: number) {
  return total === 0 ? null : Math.round((value * 1000) / total) / 10;
}

export function contactTotals(tasks: Task[], calls: Attempt[], reviews: Grade[]) {
  const onTime = tasks.filter((t) => t.status === 'done' && t.finishedOn && t.finishedOn <= t.initialDueOn).length;
  const scores = reviews.flatMap((r) => (['published', 'final'].includes(r.status) && r.score !== null ? [r.score] : []));
  const reached = calls.filter((c) => c.reached).length;
  const dial = (items: Attempt[]) => percent(items.filter((c) => c.reached).length, items.length);
  return {
    plan: percent(onTime, tasks.length),
    onTime,
    cancelled: tasks.filter((t) => t.status === 'cancelled').length,
    reach: dial(calls),
    verified: dial(calls.filter((c) => c.verified)),
    manual: dial(calls.filter((c) => !c.verified)),
    reached,
    quality: scores.length ? Math.round((10 * scores.reduce((sum, n) => sum + n, 0)) / scores.length) / 10 : null,
    graded: scores.length,
    disputed: reviews.filter((r) => r.status === 'disputed').length,
    insufficient: reviews.filter((r) => r.status === 'insufficient').length,
  };
}
