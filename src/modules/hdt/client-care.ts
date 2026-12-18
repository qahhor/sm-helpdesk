import * as z from 'zod';
import { dayNumber } from '@/i18n/format';
import { TIME_ZONE } from '@/i18n/locales';
import { HdtError } from './error';
import type { careCases } from './schema';

// RET1. Сроки считаются в часах, календарь SLA обращений здесь не используется.
export const HOUR = 3_600_000;
export const CARE_REASONS = ['product', 'service', 'onboarding', 'price', 'business', 'other', 'unknown'] as const;
export const CARE_MANUAL = ['leaving', 'problem', 'other'] as const;
export const CARE_STATUSES = ['new', 'contact', 'working', 'review', 'closed'] as const;
export const CARE_CHANNELS = ['phone', 'chat', 'email'] as const;
export const CARE_EXCEPTIONS = ['false_alarm', 'lost', 'unreachable'] as const;
export type CareCase = typeof careCases.$inferSelect;

const note = z.string().trim().min(1).max(500);
const channel = z.enum(CARE_CHANNELS);
const nextOn = z.coerce.date();
const command = {
  commandId: z.uuid(),
  ticketId: z.uuid().optional(),
  ticketNumber: z.number().int().positive().optional(),
};
export const careOpenInput = z.strictObject({ ...command, orgId: z.uuid(), reason: z.enum(CARE_MANUAL), note });
const base = { ...command, caseId: z.uuid(), version: z.number().int().positive() };
export const careChangeInput = z.discriminatedUnion('kind', [
  z.strictObject({ ...base, kind: z.literal('claim') }),
  z.strictObject({ ...base, kind: z.literal('assign'), ownerId: z.uuid() }),
  z.strictObject({ ...base, kind: z.literal('report') }),
  z.strictObject({ ...base, kind: z.literal('attempt'), channel, nextOn }),
  z.strictObject({ ...base, kind: z.literal('contact'), channel, reason: z.enum(CARE_REASONS), note, nextOn }),
  z.strictObject({ ...base, kind: z.literal('done'), note }),
  z.strictObject({ ...base, kind: z.literal('repeat'), note, nextOn }),
  z.strictObject({ ...base, kind: z.literal('confirm'), note }),
  z.strictObject({
    ...base,
    kind: z.literal('exception'),
    outcome: z.enum(CARE_EXCEPTIONS),
    contractChecked: z.boolean().optional(),
    note,
  }),
]);
export type CareChange = z.output<typeof careChangeInput>;
export type CareOpen = z.output<typeof careOpenInput>;

/** Категория A влияет на очерёдность, но сама по себе ничего не говорит о намерениях клиента. */
export function careRisk(kinds: readonly string[]) {
  const active = new Set(kinds);
  if (active.has('leaving')) return 'leaving';
  return active.size >= 2 ? 'combined' : null;
}

/** У первой проверки есть весь назначенный день по Ташкенту, у обещания и первого контакта точный срок. */
export function careTiming(
  row: Pick<CareCase, 'closedOn' | 'status' | 'contactedOn' | 'contactDueOn' | 'nextDueOn'>,
  now: Date,
) {
  const contact = !row.closedOn && !row.contactedOn ? row.contactDueOn : null;
  const next = row.closedOn ? null : row.nextDueOn;
  const contactLate = !!contact && contact < now;
  const nextLate =
    !!next && next < now && (row.status !== 'review' || dayNumber(next, TIME_ZONE) < dayNumber(now, TIME_ZONE));
  return {
    deadline: contact && (!next || contact < next) ? contact : next,
    contactSoon: !!contact && contact > now && +contact - +now <= 4 * HOUR,
    contactLate,
    nextLate,
    overdue: contactLate || nextLate,
  };
}

/** Смена владельца не переносит ни срок контакта, ни обещанную проверку. */
export function careTransition(row: CareCase, cmd: CareChange, userId: string, now: Date): Partial<CareCase> {
  if (row.version !== cmd.version || row.closedOn) throw new HdtError('changed');
  if ('nextOn' in cmd && cmd.nextOn <= now) throw new HdtError('invalid_input');
  const invalid = (): never => {
    throw new HdtError('invalid_input');
  };
  switch (cmd.kind) {
    case 'claim':
    case 'assign':
      if (cmd.kind === 'claim' && row.ownerId) throw new HdtError('already_taken');
      return {
        ownerId: cmd.kind === 'claim' ? userId : cmd.ownerId,
        status: row.status === 'new' ? 'contact' : row.status,
      };
    case 'report':
      if (!row.escalationOn || row.reportedOn) return invalid();
      return { reportedOn: now };
    case 'attempt':
      if (
        !row.ownerId ||
        !['contact', 'review'].includes(row.status) ||
        (row.status === 'review' && row.nextDueOn && now < row.nextDueOn)
      )
        return invalid();
      return { nextDueOn: cmd.nextOn };
    case 'contact':
      if (row.status !== 'contact' || !row.ownerId) return invalid();
      return { contactedOn: now, status: 'working', reasonCode: cmd.reason, nextDueOn: cmd.nextOn };
    case 'done':
      if (row.status !== 'working' || !row.ownerId) return invalid();
      return { status: 'review', nextDueOn: new Date(now.getTime() + 168 * HOUR) };
    case 'repeat':
      if (row.status !== 'review' || !row.ownerId) return invalid();
      return { status: 'working', nextDueOn: cmd.nextOn };
    case 'confirm':
      if (row.status !== 'review' || !row.ownerId || !row.nextDueOn || row.nextDueOn > now) return invalid();
      return { status: 'closed', closedOn: now, outcomeCode: 'confirmed', nextDueOn: null };
    case 'exception':
      return { status: 'closed', closedOn: now, outcomeCode: cmd.outcome, nextDueOn: null };
  }
}
