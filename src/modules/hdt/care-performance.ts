import { caseDeadlines } from './care-deadlines';

// Контроль работы сохраняет проверки после конца месяца. Счёт оплаты учитывает
// только разговоры по делам этого месяца до его конца (решение 0612).
export type CareActivity = {
  id: string;
  orgId: string;
  detectedOn: Date;
  closedOn: Date | null;
  contactDueOn: Date;
  outcomeCode: string | null;
  reasonCode: string | null;
  events: { kind: string; actorId: string | null; on: Date }[];
};
type Payment = {
  payerRef: string;
  paidOpen: string;
  paidClose: string;
  reasonCode: string | null;
  dueOn: string | null;
  renewal: string | null;
};
export type CareDelay = {
  caseId: string;
  orgId: string;
  actorId: string | null;
  due: Date;
  actual: Date | null;
} & ({ stage: 'contact'; minutes: number } | { stage: 'review'; days: number });

const actions = () => ({
  contacts: 0,
  attempts: 0,
  onTime: 0,
  checked: 0,
  confirmed: 0,
  lateContacts: 0,
  lateReviews: 0,
});
const reasonStats = () => ({ linked: 0, reached: 0, lateContacts: 0, lateReviews: 0 });

export function measureCare(cases: CareActivity[], outcomes: ReadonlyMap<string, Payment>, end: Date, now: Date) {
  const team = {
    ...actions(),
    eligible: 0,
    early: 0,
    due: 0,
    planned: 0,
    falseAlarms: 0,
    reviewDay: 0,
    missedContacts: 0,
    missedReviews: 0,
  };
  const people = new Map<string, ReturnType<typeof actions>>();
  const delays: CareDelay[] = [];
  const base = new Set<string>(),
    lost = new Set<string>(),
    retained = new Set<string>(),
    conflicts = new Set<string>(),
    due = new Set<string>(),
    renewed = new Set<string>(),
    pending = new Set<string>(),
    missing = new Set<string>();
  // По причине считаем плательщиков, по срокам команды - дела и циклы проверок.
  const departures = new Map<string, { reason: string; lateContact: boolean; lateReview: boolean }>();
  for (const p of outcomes.values()) {
    if (p.paidOpen === '1' && p.paidClose === '0')
      departures.set(p.payerRef, { reason: p.reasonCode ?? 'unknown', lateContact: false, lateReview: false });
  }
  for (const row of cases) {
    const alarm = row.outcomeCode === 'false_alarm';
    if (alarm) team.falseAlarms++;
    const eligible = row.contactDueOn <= now && !alarm;
    if (eligible) team.eligible++;
    else if (!alarm) team.early++;
    const result = outcomes.get(row.orgId);
    const departure = result && departures.get(result.payerRef);
    const first = row.events.find((e) => e.kind === 'contact' && e.on <= now);
    const { contact, reviews } = caseDeadlines({ ...row, contactedOn: first?.on ?? null }, row.events, now);
    const ref = { orgId: row.orgId, caseId: row.id };
    if (eligible && contact.late) {
      if (first) team.lateContacts++;
      else team.missedContacts++;
      if (departure) departure.lateContact = true;
      delays.push({
        ...ref,
        stage: 'contact',
        actorId: first?.actorId ?? null,
        due: contact.due,
        actual: contact.actual,
        minutes: contact.late,
      });
    }
    const checks = new Map<number, boolean>();
    for (const review of reviews) {
      if (review.state === 'cancelled') continue;
      if (review.state === 'waiting') {
        team.planned++;
        continue;
      }
      team.due++;
      if (review.index !== null) {
        checks.set(review.index, review.state === 'late');
        team.checked++;
      }
      if (review.state === 'onTime') team.reviewDay++;
      if (review.state === 'late' || review.state === 'overdue' || review.state === 'missed') {
        if (review.actual) team.lateReviews++;
        else team.missedReviews++;
        if (departure) departure.lateReview = true;
        delays.push({
          ...ref,
          stage: 'review',
          days: review.days,
          due: review.due,
          actual: review.actual,
          actorId: review.index === null ? null : row.events[review.index]!.actorId,
        });
      }
    }
    for (const [index, e] of row.events.entries()) {
      if (e.on > now || !e.actorId || !['attempt', 'repeat', 'confirm', 'contact'].includes(e.kind)) continue;
      const person = people.get(e.actorId) ?? actions();
      people.set(e.actorId, person);
      if (checks.has(index)) person.checked++;
      if (checks.get(index)) person.lateReviews++;
      if (e.kind === 'attempt') {
        team.attempts++;
        person.attempts++;
      }
      if (e.kind === 'confirm') {
        team.confirmed++;
        person.confirmed++;
      }
      if (e.kind !== 'contact') continue;
      team.contacts++;
      person.contacts++;
      if (eligible && e === first) {
        if (contact.late) person.lateContacts++;
        else {
          team.onTime++;
          person.onTime++;
        }
      }
      if (alarm || e.on >= end) continue;
      if (!result) {
        missing.add(row.orgId);
        continue;
      }
      const id = result.payerRef;
      if (result.paidOpen === '1') {
        base.add(id);
        if (result.paidClose === '1') retained.add(id);
        if (result.paidClose === '0') {
          lost.add(id);
          if (result.reasonCode && row.reasonCode && result.reasonCode !== row.reasonCode) conflicts.add(id);
        }
      }
      // Внутри одного дня порядок разговора и продления неизвестен.
      if (result.dueOn && e.on < new Date(result.dueOn + 'T00:00:00+05:00')) {
        due.add(id);
        if (result.renewal === 'renewed') renewed.add(id);
        if (result.renewal === 'pending') pending.add(id);
      }
    }
  }
  const byReason = new Map<string, ReturnType<typeof reasonStats>>();
  for (const [ref, row] of departures) {
    const stats = byReason.get(row.reason) ?? reasonStats();
    stats.linked++;
    if (lost.has(ref)) stats.reached++;
    if (row.lateContact) stats.lateContacts++;
    if (row.lateReview) stats.lateReviews++;
    byReason.set(row.reason, stats);
  }
  return {
    team,
    people,
    byReason,
    delays,
    portfolio: {
      base: base.size,
      retained: retained.size,
      lost: lost.size,
      conflicts: conflicts.size,
      due: due.size,
      renewed: renewed.size,
      pending: pending.size,
      missing: missing.size,
    },
  };
}
