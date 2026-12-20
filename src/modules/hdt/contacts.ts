import * as z from 'zod';
import { noProtoKeys } from '@/lib/no-proto';
import { decisions, goals, opening, closing, checks } from '@/modules/hdr/api/contact-scripts';
import { cleanUserText } from '@/modules/hdc/pref';
import { HdtError } from './error';
import { QA_CRITERIA } from './pref';
import { qaScore } from './qa';
import { CARE_REASONS } from './client-care';

export { goals, checkFlow, flowFor, nextStep } from '@/modules/hdr/api/contact-scripts';

export { opening, closing, checks };
export const outcomes = ['resolved', 'callback', 'transfer', 'refused', 'interrupted', 'wrong', 'missed', 'spam', 'technical'] as const;
export const attempts = ['busy', 'missed', 'voicemail', 'wrong', 'refused', 'uncertain', 'failed'] as const;
export const contactResults = [...new Set([...attempts, ...outcomes])];
export const goal = z.enum(goals);
export const note = z.string().overwrite(cleanUserText).trim().min(1).max(1000);
const time = z.iso.datetime({ offset: true }).transform((value) => new Date(value));
const owner = z.uuid();
const base = { commandId: z.uuid(), orgId: z.uuid() };
const existing = { ...base, id: z.uuid(), version: z.number().int().positive() };
const checklist = z
  .array(z.enum(checks))
  .max(checks.length)
  .refine((items) => new Set(items).size === items.length);
const draftField = z.string().overwrite(cleanUserText).max(1000);
const extra = z.strictObject({ phone: z.boolean().optional(), note: draftField, due: draftField, ownerId: z.uuid().optional() });
const draft = z.strictObject({
  actions: z.array(extra).max(5).optional(),
  summary: draftField,
  reason: draftField,
  promise: draftField,
  ownerId: z.uuid().optional(),
  due: z
    .string()
    .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/)
    .optional(),
  outcome: z.enum(outcomes).optional(),
});
const record = z.strictObject({
  draft: draft.optional(),
  capture: z.strictObject({ key: z.string().max(64), text: draftField, skip: draftField }).optional(),
  recording: z.enum(['none', 'told', 'denied']).optional(),
  feedback: z.enum(['confirmed', 'waiting', 'unresolved']).optional(),
  questions: draftField.optional(),
  agreementMessage: z.uuid().nullable().optional(),
  path: z.array(z.enum(decisions)).max(30),
  checked: checklist,
  identityMethod: z.enum(['manual', 'account', 'procedure']).optional(),
  surveySkip: note.optional(),
  skips: z.partialRecord(z.enum(checks), note).optional(),
  reason: note.optional(),
});
export const stateSchema = record.extend({
  rulesVersion: z.int().positive().optional(),
  entries: z.array(z.strictObject({
    key: z.string(), revision: z.int(), index: z.int(), answer: draftField, skip: draftField,
    at: z.iso.datetime(), author: z.uuid(), stale: z.boolean(),
  })).max(100).optional(),
  handoff: z.strictObject({ author: z.uuid(), recipient: z.uuid(), at: z.iso.datetime(), note }).optional(),
  participants: z.array(z.uuid()).min(1),
  marks: noProtoKeys(z.record(z.string(), z.strictObject({ author: z.uuid(), at: z.string() }))),
  taskId: z.uuid().optional(),
  questionId: z.uuid().optional(),
  previous: z
    .array(
      z.strictObject({
        path: z.array(z.enum(decisions)).max(30),
        revision: z.number(),
        at: z.iso.datetime(),
        staleFrom: z.int().min(0).max(29).optional(),
      }),
    )
    .max(20)
    .optional(),
  wrapOn: z.iso.datetime().optional(),
  reminded: z.array(z.uuid()).optional(),
  direction: z.enum(['in', 'out']).optional(),
});

const progress = record.omit({ reason: true }).optional();
export const commandSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    ...base,
    kind: z.literal('start'),
    channel: z.enum(['phone', 'chat']),
    goal,
    ticketId: z.uuid().optional(),
    taskId: z.uuid().optional(),
    callId: z.uuid().optional(),
    dialId: z.uuid().optional(),
  }),
  z.strictObject({ ...existing, kind: z.literal('reconcile'), callId: z.uuid(), reason: note }),
  z.strictObject({ ...existing, kind: z.literal('insert'), progress, locale: z.enum(['ru', 'uz', 'en']) }),
  z.strictObject({ ...existing, kind: z.literal('save'), ...record.shape }),
  z.strictObject({ ...existing, kind: z.literal('ended'), progress }),
  z.strictObject({
    ...existing,
    kind: z.literal('changeScript'),
    progress,
    goal,
    reason: note,
    manualScriptId: z.uuid().optional(),
  }),
  z.strictObject({ ...existing, kind: z.literal('transfer'), progress, ownerId: owner, note: note.optional() }),
  z.strictObject({
    ...existing,
    kind: z.literal('finish'),
    care: z
      .strictObject({ caseId: z.uuid(), version: z.number().int().positive(), reason: z.enum(CARE_REASONS), nextOn: time })
      .optional(),
    progress,
    outcome: z.enum(outcomes),
    summary: note,
    actions: z.array(z.strictObject({ phone: z.boolean().optional(), note, ownerId: owner, due: time })).max(5).optional(),
    reason: note.optional(),
    promise: note.optional(),
    due: time.optional(),
    ownerId: owner.optional(),
  }),
  z.strictObject({
    ...base,
    kind: z.literal('create'),
    contactLanguage: z.enum(['ru', 'uz', 'en']).optional(),
    warningMinutes: z.int().min(0).max(10080).optional(),
    personId: z.uuid().optional(),
    goal,
    note,
    due: time,
    ownerId: owner.optional(),
  }),
  z.strictObject({ ...existing, kind: z.literal('claim') }),
  z.strictObject({ ...existing, kind: z.literal('setPerson'), personId: z.uuid() }),
  z.strictObject({ ...existing, kind: z.literal('assign'), ownerId: owner }),
  z.strictObject({ ...existing, kind: z.literal('reschedule'), due: time, reason: note }),
  z.strictObject({ ...existing, kind: z.literal('attempt'), outcome: z.enum(attempts), reason: note, due: time.optional() }),
  z.strictObject({ ...existing, kind: z.literal('fulfil'), reason: note }),
  z.strictObject({ ...existing, kind: z.literal('cancel'), reason: note }),
]);

export type ContactCommand = z.infer<typeof commandSchema>;
export type Answers = z.infer<typeof stateSchema>;
export function invalid(): never {
  throw new HdtError('invalid_input');
}

export function validateClosure(outcome: (typeof outcomes)[number], items: string[], reason: string | null, promise: boolean) {
  if (['transfer', 'interrupted', 'callback'].includes(outcome) && !promise) invalid();
  if (outcome !== 'resolved' && !reason?.trim()) invalid();
  if (outcome === 'resolved' && !checks.every((key) => items.includes(key))) invalid();
  if (promise && !['transfer', 'interrupted', 'callback', 'technical'].includes(outcome)) invalid();
}

export function pending(ended: Date, now: Date) {
  const minutes = (now.getTime() - ended.getTime()) / 60000;
  return minutes >= 60 ? 'lead' : minutes >= 15 ? 'operator' : null;
}

const day = 86400000;
export function eligibility(
  org: { category: string | null; since: Date; last: Date | null; blocked: boolean; scheduled: boolean },
  now: Date,
) {
  const from = +now - 30 * day;
  if (org.blocked) return 'blocked';
  if (org.scheduled) return 'scheduled';
  if (org.category !== 'A') return 'category';
  if (+org.since > from) return 'unknown';
  if (org.last && +org.last >= from && org.last < now) return 'recent';
  return 'ready';
}

/** Выбираем наименьшую долю загрузки. При равенстве следующий по кругу. */
export function assignBatch(
  size: number,
  members: { id: string; load: number; limit: number; added?: number }[],
  mode: 'capacity' | 'equal' = 'capacity',
) {
  const team = members.map((person, index) => ({ ...person, order: index, added: person.added ?? 0 }));
  const owners: (string | null)[] = [];
  for (let i = 0; i < size; i++) {
    const next = team
      .filter((item) => item.load < item.limit)
      .sort((a, b) => (mode === 'equal' ? a.added - b.added : a.load * b.limit - b.load * a.limit) || a.order - b.order)[0];
    owners.push(next?.id ?? null);
    if (next) {
      next.load++;
      next.added++;
      next.order = members.length + i;
    }
  }
  return owners;
}

export function gradeReview(values: number[], critical: boolean) {
  if (values.length === 0 && !critical) return null;
  if (values.length !== QA_CRITERIA.length || values.some((v) => ![0, 1, 2].includes(v))) invalid();
  const [understood, correct, clarity, tone, process] = values as [number, number, number, number, number];
  return qaScore({ understood, correct, clarity, tone, process }, critical);
}

/** Только учебный набор без текста. Производственные диалоги в модель не передаются. */
export function analyseTraining(samples: { speaker: 'client' | 'staff' | 'unknown'; id: string; tags: string[] }[]) {
  if (
    !samples.some((s) => s.speaker === 'client') ||
    !samples.some((s) => s.speaker === 'staff') ||
    samples.some((s) => !s.id || s.speaker === 'unknown') ||
    new Set(samples.map((s) => s.id)).size !== samples.length
  ) {
    return { status: 'manual' } as const;
  }
  const suggestions = QA_CRITERIA.map((criterion) => ({
    criterion,
    evidence: samples.filter((s) => s.speaker === 'staff' && s.tags.includes(criterion)).map((s) => s.id),
  }));
  return { status: 'draft', suggestions } as const;
}
