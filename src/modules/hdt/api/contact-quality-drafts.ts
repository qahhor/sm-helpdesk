import 'server-only';
import { randomUUID } from 'node:crypto';
import { and, desc, eq, gte, lte, sql } from 'drizzle-orm';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import { withActor, type SystemActor } from '@/db/with-actor';
import { writeAudit, type StaffContext } from '@/modules/hdc/api';
import { QA_CRITERIA } from '../pref';
import { invalid, note, stateSchema } from '../contacts';
import { HdtError } from '../error';
import { contactReviewDrafts as drafts } from '../contact-quality-schema';
import { contactReviews, contactEvents, contacts, ticketMessages } from '../schema';
import { allowedOrgs, contactAccess } from './contacts';

export const reviewRef = z.strictObject({
  orgId: z.uuid(),
  id: z.uuid(),
  agentId: z.uuid(),
  version: z.number().int().nonnegative(),
});
type Ref = z.infer<typeof reviewRef>;
export const speaker = z.enum(['staff', 'mixed', 'client', 'unknown']);
export const language = z.enum(['ru', 'uz', 'en', 'mixed']);
const mark = z.enum(['', '0', '1', '2']).optional();
const second = z
  .string()
  .regex(/^\d{0,7}$/)
  .optional();
const text = note.or(z.literal('')).optional();
export const proofs = z.partialRecord(
  z.enum(QA_CRITERIA),
  z.strictObject({
    reason: text,
    messageId: z.uuid().or(z.literal('')).optional(),
    from: second,
    to: second,
  }),
);
const fields = z.strictObject({
  proofs: proofs.optional(),
  understood: mark,
  correct: mark,
  clarity: mark,
  tone: mark,
  process: mark,
  critical: z.enum(['', '1']).optional(),
  from: second,
  to: second,
  speaker: speaker.or(z.literal('')).optional(),
  language: language.or(z.literal('')).optional(),
  messageId: z.uuid().or(z.literal('')).optional(),
  evidence: text,
  strength: text,
  advice: text,
});
const draftSchema = reviewRef.extend({ revision: z.number().int().nonnegative(), fields });

export async function reviewState(tx: Tx, pilot: string[], ref: Ref, lock = true) {
  const { orgId, id, agentId } = ref;
  await allowedOrgs(tx, pilot, orgId);
  const query = tx
    .select()
    .from(contacts)
    .where(and(eq(contacts.orgId, orgId), eq(contacts.contactId, id)));
  const [row] = await (lock ? query.for('update') : query);
  if (!row?.endedOn || row.status !== 'closed' || !stateSchema.parse(row.answers).participants.includes(agentId))
    throw new HdtError('not_found');
  const [last] = await tx
    .select()
    .from(contactReviews)
    .where(and(eq(contactReviews.orgId, orgId), eq(contactReviews.contactId, id), eq(contactReviews.agentId, agentId)))
    .orderBy(desc(contactReviews.version))
    .limit(1);
  if (ref.version !== (last?.version ?? 0)) throw new HdtError('changed');
  return { row, last };
}

export function canEditReview(last: typeof contactReviews.$inferSelect | undefined, actor: string) {
  if (last && last.status !== 'disputed' && last.status !== 'insufficient') throw new HdtError('changed');
  if (last?.status === 'disputed' && last.reviewerId === actor) throw new HdtError('forbidden');
}

async function draftTx(tx: Tx, ref: Ref, actor: string) {
  const [row] = await tx
    .select()
    .from(drafts)
    .where(
      and(
        eq(drafts.orgId, ref.orgId),
        eq(drafts.contactId, ref.id),
        eq(drafts.agentId, ref.agentId),
        eq(drafts.reviewerId, actor),
        eq(drafts.version, ref.version),
      ),
    )
    .limit(1);
  return row;
}

export async function finishDraftTx(tx: Tx, ref: Ref, actor: string, revision: number) {
  const row = await draftTx(tx, ref, actor);
  if ((row?.revision ?? 0) !== revision) throw new HdtError('changed');
  if (row) await tx.delete(drafts).where(eq(drafts.draftId, row.draftId));
}

export async function reviewDraft(ctx: StaffContext, input: unknown) {
  const parsed = reviewRef.safeParse(input);
  if (!parsed.success) invalid();
  const ref = parsed.data;
  const { team, pilot } = await contactAccess(ctx);
  const actor = ctx.actor.userId;
  if (!team || ref.agentId === actor) throw new HdtError('forbidden');
  return withActor(ctx.actor, async (tx) => {
    const { last } = await reviewState(tx, pilot, ref, false);
    if (last && last.status !== 'insufficient' && (last.status !== 'disputed' || last.reviewerId === actor)) return null;
    const draft = await draftTx(tx, ref, actor);
    return draft ? { revision: draft.revision, fields: fields.parse(draft.fields), expiresOn: draft.expiresOn } : null;
  });
}

export async function checkReviewMessage(tx: Tx, row: typeof contacts.$inferSelect, agentId: string, messageId: string) {
  if (row.channel !== 'chat' || !row.ticketId || !row.endedOn) invalid();
  const [msg] = await tx
    .select({ id: ticketMessages.messageId })
    .from(ticketMessages)
    .where(
      and(
        eq(ticketMessages.ticketId, row.ticketId),
        eq(ticketMessages.orgId, row.orgId),
        eq(ticketMessages.authorId, agentId),
        eq(ticketMessages.authorType, 'staff'),
        eq(ticketMessages.isInternal, false),
        eq(ticketMessages.isAuto, false),
        eq(ticketMessages.messageId, messageId),
        gte(ticketMessages.createdOn, row.startedOn),
        lte(ticketMessages.createdOn, row.endedOn),
      ),
    );
  if (!msg) invalid();
}

export async function saveReviewDraft(ctx: StaffContext, input: unknown) {
  const parsed = draftSchema.safeParse(input);
  if (!parsed.success) invalid();
  const cmd = parsed.data;
  const { team, pilot } = await contactAccess(ctx);
  const reviewerId = ctx.actor.userId;
  if (!team || cmd.agentId === reviewerId) throw new HdtError('forbidden');
  return withActor(ctx.actor, async (tx) => {
    const { last, row } = await reviewState(tx, pilot, cmd);
    canEditReview(last, reviewerId);
    const { orgId, id: contactId, agentId, version, fields } = cmd;
    if (row.channel === 'phone' ? fields.messageId : fields.from || fields.to || fields.speaker || fields.language) invalid();
    for (const proof of Object.values(fields.proofs ?? {})) {
      if (!proof) continue;
      if (row.channel === 'phone' ? proof.messageId : proof.from || proof.to) invalid();
      if (proof.messageId) await checkReviewMessage(tx, row, agentId, proof.messageId);
    }
    if (fields.messageId) await checkReviewMessage(tx, row, agentId, fields.messageId);
    const old = await draftTx(tx, cmd, reviewerId);
    if (cmd.revision !== (old?.revision ?? 0)) throw new HdtError('changed');
    const revision = cmd.revision + 1;
    if (old) await tx.update(drafts).set({ fields, revision }).where(eq(drafts.draftId, old.draftId));
    else await tx.insert(drafts).values({ orgId, contactId, agentId, reviewerId, version, revision, fields });
    await writeAudit(tx, {
      action: 'org.contact_changed',
      objectType: 'organization',
      objectId: orgId,
      orgId,
      diff: { id: contactId, agentId, version, revision, kind: 'reviewDraft' },
    });
    return revision;
  });
}

export async function acknowledgeReview(ctx: StaffContext, input: unknown) {
  const parsed = reviewRef.safeParse(input);
  if (!parsed.success) invalid();
  const { pilot } = await contactAccess(ctx);
  const { orgId, id, agentId, version } = parsed.data;
  if (agentId !== ctx.actor.userId) throw new HdtError('forbidden');
  return withActor(ctx.actor, async (tx) => {
    const { last } = await reviewState(tx, pilot, parsed.data);
    if (!last || !['published', 'final'].includes(last.status)) invalid();
    const [existing] = await tx
      .select({ id: contactEvents.eventId })
      .from(contactEvents)
      .where(
        and(
          eq(contactEvents.objectId, id),
          eq(contactEvents.orgId, orgId),
          eq(contactEvents.actorId, agentId),
          eq(contactEvents.eventKind, 'reviewRead'),
          eq(contactEvents.version, version),
        ),
      )
      .limit(1);
    if (existing) return;
    await tx.insert(contactEvents).values({
      orgId,
      actorId: agentId,
      commandId: randomUUID(),
      objectId: id,
      eventKind: 'reviewRead',
      digest: last.reviewId,
      version,
      details: { reviewId: last.reviewId },
    });
    await writeAudit(tx, {
      action: 'org.contact_changed',
      objectType: 'organization',
      objectId: orgId,
      orgId,
      diff: { id, agentId, version, kind: 'reviewRead' },
    });
  });
}

export async function purgeExpiredReviewDrafts(actor: SystemActor, now: Date) {
  if (actor.type !== 'system' || actor.job !== 'care.due') throw new HdtError('forbidden');
  if (!z.date().safeParse(now).success) invalid();
  return withActor(actor, async (tx) => {
    await tx.execute(sql`select set_config('app.cc1_due','1',true)`);
    return (await tx.delete(drafts).where(lte(drafts.expiresOn, now))).rowCount;
  });
}
