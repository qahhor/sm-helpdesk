import 'server-only';
import { and, eq, gt, gte, isNotNull, lt, inArray, max, lte, notInArray, sql } from 'drizzle-orm';
import { withActor } from '@/db/with-actor';
import { inContactScope, linkedCallIds, reconciliationSource } from '@/modules/hdt/api/contacts';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import type { StaffContext } from '@/modules/hdc/api';
import { calls, callRecordings } from '../schema';
import { recordingConfig } from '../core/recordings';

/** Входящие с подтверждённой организацией, в том числе без созданного обращения. */
export async function incomingContactsTx(tx: Tx, ids: string[], now: Date) {
  if (!ids.length) return new Set<string>();
  const rows = await tx
    .select({ orgId: calls.orgId, last: max(calls.startedOn) })
    .from(calls)
    .where(
      and(
        inArray(calls.orgId, ids),
        eq(calls.direction, 'in'),
        gte(calls.startedOn, new Date(+now - 30 * 86400000)),
        lt(calls.startedOn, now),
      ),
    )
    .groupBy(calls.orgId);
  return new Set(rows.flatMap((r) => (r.orgId ? [r.orgId] : [])));
}

/** Метка завершения привязанного звонка для фонового контроля оформления. */
export async function callEndedTx(tx: Tx, orgId: string, callId: string) {
  const [call] = await tx
    .select({ end: calls.endedOn })
    .from(calls)
    .where(and(eq(calls.orgId, orgId), eq(calls.callId, callId)));
  return call?.end ?? null;
}

/** Проверяем в той же транзакции фактическую привязку, а не совпадение номера. */
export async function contactCallChecks(ctx: StaffContext) {
  const enabled = ctx.actor.staffRole === 'admin' && (await recordingConfig()).recording;
  return {
    async answered(
      tx: Tx,
      callId: string,
      orgId: string,
      ticketId?: string,
      expected?: { personId?: string | null; since?: Date },
    ) {
      const [row] = await tx
        .select({
          direction: calls.direction,
          startedOn: calls.startedOn,
          answeredOn: calls.answeredOn,
          durationS: calls.durationS,
        })
        .from(calls)
        .where(
          and(
            eq(calls.callId, callId),
            eq(calls.orgId, orgId),
            isNotNull(calls.answeredOn),
            eq(calls.staffUserId, ctx.actor.userId),
            ticketId ? eq(calls.ticketId, ticketId) : undefined,
            expected?.personId ? eq(calls.userId, expected.personId) : undefined,
            expected?.personId ? isNotNull(calls.identityCheckedOn) : undefined,
            expected?.since ? gte(calls.startedOn, expected.since) : undefined,
          ),
        )
        .for('share');
      return row ?? null;
    },
    async recording(tx: Tx, callId: string, orgId: string, agentId: string, to: number) {
      if (!enabled) return false;
      const [row] = await tx
        .select({ id: calls.callId })
        .from(calls)
        .innerJoin(callRecordings, eq(callRecordings.callId, calls.callId))
        .where(
          and(
            eq(calls.callId, callId),
            eq(calls.orgId, orgId),
            eq(calls.staffUserId, agentId),
            isNotNull(calls.answeredOn),
            isNotNull(calls.endedOn),
            gte(calls.durationS, to),
            gt(callRecordings.deleteAfter, new Date()),
          ),
        )
        .for('share', { of: calls });
      return Boolean(row);
    },
  };
}

/** Карточка звонка. Номер или предварительное совпадение не служат основанием для перехода к человеку. */
export async function confirmedParticipant(ctx: StaffContext, input: unknown) {
  const ref = z.strictObject({ callId: z.uuid(), orgId: z.uuid() }).safeParse(input);
  if (!ref.success || !(await inContactScope(ctx, ref.data.orgId))) return null;
  const { callId, orgId } = ref.data;
  const [row] = await withActor(ctx.actor, (tx) =>
    tx
      .select({ id: calls.userId })
      .from(calls)
      .where(
        and(
          eq(calls.orgId, orgId),
          eq(calls.callId, callId),
          isNotNull(calls.identityCheckedOn),
          isNotNull(calls.answeredOn),
          ctx.actor.staffRole === 'care' || ctx.actor.staffRole === 'admin' ? undefined : eq(calls.staffUserId, ctx.actor.userId),
        ),
      ),
  );
  return row?.id ?? null;
}

/** Время определяет порядок подсказок, подтверждает только оператор командой reconcile. */
export async function reconciliationCandidates(ctx: StaffContext, contactId: unknown) {
  const source = await reconciliationSource(ctx, contactId);
  if (!source) return [];
  const { orgId, start, end, ticket, direction, person } = source;
  const window = 60 * 60 * 1000;
  return withActor(ctx.actor, (tx) => tx
    .select({ id: calls.callId, start: calls.startedOn, direction: calls.direction, seconds: calls.durationS })
    .from(calls)
    .where(and(
      eq(calls.orgId, orgId), eq(calls.staffUserId, ctx.actor.userId),
      eq(calls.status, 'ended'), isNotNull(calls.answeredOn), isNotNull(calls.endedOn),
      gte(calls.startedOn, new Date(+start - window)), lte(calls.startedOn, new Date(Math.min(+start + window, end ? +end : Date.now()))),
      ticket ? eq(calls.ticketId, ticket) : undefined,
      direction ? eq(calls.direction, direction) : undefined,
      person ? and(eq(calls.userId, person), isNotNull(calls.identityCheckedOn)) : undefined,
      notInArray(calls.callId, linkedCallIds(tx, orgId)),
    ))
    .orderBy(sql`abs(extract(epoch from ${calls.startedOn} - ${start.toISOString()}::timestamptz))`, calls.callId)
    .limit(15));
}

/** Подзапрос для персональной сводки. Неподтверждённые совпадения телефона исключены. */
export function verifiedCallsTx(tx: Tx, orgId: string, personId: string) {
  return tx.select({ id: calls.callId }).from(calls).where(and(
    eq(calls.orgId,orgId),eq(calls.userId,personId),isNotNull(calls.identityCheckedOn),isNotNull(calls.answeredOn),
  ));
}
