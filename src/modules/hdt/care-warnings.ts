import { reviewWindows } from './care-deadlines';
import type { CareActivity } from './care-performance';
import type { careOutcomes } from './schema';

type Payment = Pick<typeof careOutcomes.$inferSelect, 'payerRef' | 'paidOpen' | 'paidClose' | 'dueOn' | 'renewal'>;
export type WarnedCase = Pick<CareActivity, 'orgId' | 'contactDueOn' | 'events'> & { alertedOn: Date };
type Payer = { payment: Payment; first: { on: Date; late: boolean } | null };

const group = () => ({ base: 0, retained: 0, lost: 0 });
const renewals = () => ({ due: 0, renewed: 0, notRenewed: 0, pending: 0 });
const actions = () => ({ contacts: 0, lateContacts: 0, attempts: 0, checked: 0, lateReviews: 0, confirmed: 0 });

function countPayment(row: ReturnType<typeof group>, payment: Payment) {
  row.base++;
  if (payment.paidClose === '1') row.retained++;
  if (payment.paidClose === '0') row.lost++;
}

function countRenewal(row: ReturnType<typeof renewals>, payment: Payment) {
  row.due++;
  if (payment.renewal === 'renewed') row.renewed++;
  if (payment.renewal === 'not_renewed') row.notRenewed++;
  if (payment.renewal === 'pending') row.pending++;
}

// Журнал поступает в порядке событий. Берём только работу по тому же делу после предупреждения.
// Срок первого разговора считается от открытия дела, даже если риск повысился позднее.
export function measureWarnings(cases: WarnedCase[], payments: ReadonlyMap<string, Payment>, end: Date) {
  const payers = new Map<string, Payer>();
  const missing = new Set<string>();
  const notInBase = new Set<string>();
  const people = new Map<string, ReturnType<typeof actions>>();
  const cutoff = new Date(+end - 1);
  for (const row of cases) {
    const payment = payments.get(row.orgId);
    if (!payment) {
      missing.add(row.orgId);
      continue;
    }
    if (payment.paidOpen !== '1') {
      notInBase.add(payment.payerRef);
      continue;
    }
    const payer: Payer = payers.get(payment.payerRef) ?? { payment, first: null };
    payers.set(payment.payerRef, payer);
    // Начало проверки могло предшествовать предупреждению. Индексы относятся ко всему журналу дела.
    const checks = new Map<number, boolean>();
    for (const r of reviewWindows(row.events, cutoff)) {
      if (r.index !== null) checks.set(r.index, r.state === 'late');
    }
    for (const [i, e] of row.events.entries()) {
      if (e.on < row.alertedOn || e.on >= end) continue;
      const late = e.on > row.contactDueOn;
      if (e.kind === 'contact' && (!payer.first || e.on < payer.first.on ||
        (+e.on === +payer.first.on && !late))) payer.first = { on: e.on, late };
      if (!e.actorId || !['contact', 'attempt', 'confirm'].includes(e.kind) && !checks.has(i)) continue;
      const person = people.get(e.actorId) ?? actions();
      people.set(e.actorId, person);
      if (e.kind === 'contact') {
        person.contacts++;
        if (late) person.lateContacts++;
      }
      if (e.kind === 'attempt') person.attempts++;
      if (e.kind === 'confirm') person.confirmed++;
      if (checks.has(i)) person.checked++;
      if (checks.get(i)) person.lateReviews++;
    }
  }
  const total = group(), withContact = group(), withoutContact = group(), onTime = group(), late = group();
  const planned = renewals(), beforeDue = renewals();
  const byDue = new Map<number, { from: number; to: number; early: ReturnType<typeof renewals>; other: ReturnType<typeof renewals> }>();
  for (const { payment, first } of payers.values()) {
    countPayment(total, payment);
    countPayment(first ? withContact : withoutContact, payment);
    if (first) countPayment(first.late ? late : onTime, payment);
    if (!payment.dueOn) continue;
    countRenewal(planned, payment);
    // Реестр даёт плановый день, а не точное время решения.
    const early = first && first.on < new Date(payment.dueOn + 'T00:00:00+05:00');
    if (early) countRenewal(beforeDue, payment);
    const day = Number(payment.dueOn.slice(-2));
    const from = Math.floor((day - 1) / 7) * 7 + 1;
    const last = new Date(+end - 1 + 5 * 3600_000).getUTCDate();
    const bucket = byDue.get(from) ?? { from, to: Math.min(from + 6, last), early: renewals(), other: renewals() };
    countRenewal(early ? bucket.early : bucket.other, payment);
    byDue.set(from, bucket);
  }
  return {
    cases: cases.length,
    missing: missing.size,
    notInBase: notInBase.size,
    total, withContact, withoutContact, onTime, late,
    renewals: planned, beforeDue, people, byDue: [...byDue.values()].sort((a,b) => a.from - b.from),
  };
}
