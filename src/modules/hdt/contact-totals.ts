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

/** За задачу отвечает назначенный сотрудник, за попытку - её автор, за оценку - оцениваемый участник. */
export function compareContacts(
  tasks: (Task & {ownerId:string|null; campaignId:string|null})[],
  calls: (Attempt & {actorId:string; campaignId:string|null})[],
  reviews: (Grade & {agentId:string; campaignId:string|null})[],
  byCampaign: boolean,
) {
  const groups = new Map<string,{tasks:Task[];calls:Attempt[];reviews:Grade[]}>();
  function group(person:string|null,campaign:string|null) {
    if(byCampaign && !campaign) return;
    const id = (byCampaign ? campaign : person) ?? '';
    const bucket = groups.get(id) ?? {tasks:[],calls:[],reviews:[]};
    groups.set(id,bucket);
    return bucket;
  }
  for (const task of tasks) group(task.ownerId,task.campaignId)?.tasks.push(task);
  for (const call of calls) group(call.actorId,call.campaignId)?.calls.push(call);
  for (const review of reviews) group(review.agentId,review.campaignId)?.reviews.push(review);
  return Array.from(groups,([id,g]) => ({
    id, tasks:g.tasks.length, calls:g.calls.length, reviews:g.reviews.length,
    done:g.tasks.filter(task=>task.status==='done').length,
    verify:g.tasks.filter(task=>task.status==='verify').length,
    ...contactTotals(g.tasks,g.calls,g.reviews),
  }));
}
