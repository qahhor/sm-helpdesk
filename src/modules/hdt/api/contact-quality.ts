import 'server-only';
import * as z from 'zod';
import { and, asc, desc, eq, gte, inArray, lte, ne, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { withActor } from '@/db/with-actor';
import { writeAudit, type StaffContext } from '@/modules/hdc/api';
import { gradeReview, invalid, note, stateSchema } from '../contacts';
import { HdtError } from '../error';
import { contactReviews, contacts, ticketMessages } from '../schema';
import { allowedOrgs, contactAccess } from './contacts';
import { canEditReview, finishDraftTx, language, reviewRef, reviewState, speaker } from './contact-quality-drafts';
export { acknowledgeReview, purgeExpiredReviewDrafts, reviewDraft, saveReviewDraft } from './contact-quality-drafts';

export { QA_CRITERIA } from '../pref';
type RecordingCheck = (
  tx: Tx,
  callId: string,
  orgId: string,
  agentId: string,
  to: number,
  confirmedTransfer: boolean,
  attributed: boolean,
) => Promise<boolean>;
const ref = { ...reviewRef.shape, evidence: note };
const grade = z.strictObject({
  ...ref,
  values: z.array(z.number().int().min(0).max(2)).max(5),
  critical: z.boolean(),
  advice: note,
  strength: note.optional(),
  messageId: z.uuid().optional(),
  from: z.number().int().nonnegative().optional(),
  to: z.number().int().positive().optional(),
  revision: z.number().int().nonnegative().default(0),
  speaker: speaker.optional(),
  language: language.optional(),
});
const schema = z.union([grade, z.strictObject({ ...ref, dispute: z.literal(true), messageId: z.uuid().optional() })]);

export async function reviewContact(ctx: StaffContext, input: unknown, verify?: RecordingCheck) {
  const access = await contactAccess(ctx);
  const parsed = schema.safeParse(input);
  if (!parsed.success) invalid();
  const cmd = parsed.data;
  const { orgId, id, agentId, evidence } = cmd;
  const actor = ctx.actor.userId;
  const dispute = 'dispute' in cmd;
  if (dispute !== (actor === agentId) || (!dispute && !access.team)) throw new HdtError('forbidden');
  return withActor(ctx.actor, async (tx) => {
    const { row, last } = await reviewState(tx, access.pilot, cmd);
    if (!row.endedOn) invalid();
    const version = cmd.version + 1;
    const base = { orgId, contactId: id, agentId, evidence, version };
    if (cmd.messageId) {
      if (row.channel !== 'chat' || !row.ticketId) invalid();
      const [msg] = await tx
        .select({ id: ticketMessages.messageId })
        .from(ticketMessages)
        .where(
          and(
            eq(ticketMessages.ticketId, row.ticketId),
            eq(ticketMessages.orgId, orgId),
            eq(ticketMessages.authorId, agentId),
            eq(ticketMessages.authorType, 'staff'),
            eq(ticketMessages.isInternal, false),
            eq(ticketMessages.isAuto, false),
            eq(ticketMessages.messageId, cmd.messageId),
            gte(ticketMessages.createdOn, row.startedOn),
            lte(ticketMessages.createdOn, row.endedOn),
          ),
        );
      if (!msg) invalid();
    }
    if (dispute) {
      if (last?.status !== 'published') invalid();
      await tx.insert(contactReviews).values({
        ...base,
        reviewerId: last.reviewerId,
        status: 'disputed',
        points: cmd.messageId ? { ...(last.points as object), messageId: cmd.messageId } : last.points,
        score: last.score,
        isCritical: last.isCritical,
        advice: last.advice,
      });
    } else {
      canEditReview(last, actor);
      await finishDraftTx(tx, cmd, actor, cmd.revision);
      const score = gradeReview(cmd.values, cmd.critical);
      const audio = cmd.from !== undefined || cmd.to !== undefined || cmd.speaker || cmd.language;
      if (audio) {
        const confirmed = cmd.speaker === 'staff' && !!cmd.language;
        const transferred = stateSchema.parse(row.answers).participants.length > 1;
        if (
          row.channel !== 'phone' ||
          !verify ||
          !row.callId ||
          cmd.from === undefined ||
          !cmd.to ||
          cmd.to <= cmd.from ||
          (score !== null && (cmd.speaker || cmd.language || transferred) && !confirmed) ||
          !(await verify(
            tx,
            row.callId,
            orgId,
            agentId,
            cmd.to,
            transferred && (confirmed || score === null),
            score === null || confirmed,
          ))
        )
          invalid();
        if (score !== null && transferred) {
          // Нельзя зачесть одно и то же время двум разным сотрудникам.
          const others = await tx
            .selectDistinctOn([contactReviews.agentId], { points: contactReviews.points, score: contactReviews.score })
            .from(contactReviews)
            .where(and(eq(contactReviews.orgId, orgId), eq(contactReviews.contactId, id), ne(contactReviews.agentId, agentId)))
            .orderBy(contactReviews.agentId, desc(contactReviews.version));
          for (const other of others) {
            const { from, to } = other.points as { from?: number; to?: number };
            if (other.score !== null && from !== undefined && to !== undefined && cmd.from < to && cmd.to > from) invalid();
          }
        }
      }
      if (score !== null) {
        if (['missed', 'wrong'].includes(row.outcome ?? '')) invalid();
        if (row.channel === 'chat') {
          if (!row.ticketId || !cmd.messageId) invalid();
        } else if (!audio || cmd.messageId) invalid();
      } else if (last?.status === 'disputed' || cmd.messageId || (audio && !cmd.speaker)) invalid();
      const status = score === null ? 'insufficient' : last?.status === 'disputed' ? 'final' : 'published';
      await tx.insert(contactReviews).values({
        ...base,
        status,
        reviewerId: actor,
        advice: cmd.advice,
        isCritical: cmd.critical,
        points: {
          rules: 1,
          strength: cmd.strength,
          values: cmd.values,
          messageId: cmd.messageId,
          from: cmd.from,
          to: cmd.to,
          speaker: cmd.speaker,
          language: cmd.language,
          attribution: cmd.speaker ? 'manual' : undefined,
        },
        score,
      });
    }
    await writeAudit(tx, {
      action: 'org.contact_changed',
      objectType: 'organization',
      objectId: orgId,
      orgId,
      diff: { id, agentId, version, kind: dispute ? 'dispute' : 'review' },
    });
    return version;
  });
}

/** Публичный контекст обращения. В оценку можно включить только ответ сотрудника во время контакта. */
export async function contactMessages(ctx: StaffContext, id: string, offset = 0) {
  const access = await contactAccess(ctx);
  if (!z.uuid().safeParse(id).success || !Number.isSafeInteger(offset) || offset < 0 || offset > 1000000) invalid();
  return withActor(ctx.actor, async (tx) => {
    const ids = (await allowedOrgs(tx, access.pilot)).map((o) => o.orgId);
    const [row] = await tx
      .select()
      .from(contacts)
      .where(and(eq(contacts.contactId, id), inArray(contacts.orgId, ids)));
    if (!row?.ticketId || row.channel !== 'chat') throw new HdtError('not_found');
    const visible = and(
      eq(ticketMessages.ticketId, row.ticketId),
      eq(ticketMessages.orgId, row.orgId),
      eq(ticketMessages.isInternal, false),
    );
    const order = [asc(ticketMessages.createdOn), asc(ticketMessages.messageId)];
    const messages = await tx
      .select({
        id: ticketMessages.messageId,
        author: ticketMessages.authorId,
        type: ticketMessages.authorType,
        body: ticketMessages.body,
        time: ticketMessages.createdOn,
        auto: ticketMessages.isAuto,
      })
      .from(ticketMessages)
      .where(visible)
      .orderBy(...order)
      .offset(offset)
      .limit(51);
    // Позиции только тех реплик, на которые ссылаются доступные редакции оценки.
    const numbered = tx
      .select({
        id: ticketMessages.messageId,
        number: sql<number>`(row_number() over (order by ${ticketMessages.createdOn}, ${ticketMessages.messageId}))::int`.as(
          'position',
        ),
      })
      .from(ticketMessages)
      .where(visible)
      .as('numbered');
    const refs = await tx
      .selectDistinct({ id: numbered.id, number: numbered.number })
      .from(numbered)
      .innerJoin(contactReviews, sql`${contactReviews.points}->>'messageId' = ${numbered.id}::text`)
      .where(and(eq(contactReviews.contactId, id), eq(contactReviews.orgId, row.orgId)));
    const positions = new Map(refs.map(({ id, number }) => [id, { number, offset: Math.floor((number - 1) / 50) * 50 }]));
    return { messages: messages.slice(0, 50), more: messages.length > 50, positions };
  });
}
