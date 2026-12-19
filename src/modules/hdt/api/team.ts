import 'server-only';
import { and, asc, eq, inArray, or, sql } from 'drizzle-orm';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { recordTicketSignature, wakeAutomation, writeAudit } from '@/modules/hdc/api';
import { cleanUserText } from '@/modules/hdc/pref';
import { wakeOutbox } from '@/modules/hdn/api/outbox';
import { memberForStaff, namesOf, type StaffContext } from '@/modules/hdu/api';
import { guestSenders, SERVICE_ORG_ID } from '@/modules/hdu/api/guests';
import { assertCanWrite, lockAgentTicket } from '../core/agent-actions';
import { createTicketForClientTx } from '../core/tickets';
import { HdtError } from '../error';
import { numberInput, parseInput } from '../input';
import { canHandleLine } from '../pref';
import { teamItems, ticketMessages, tickets } from '../schema';
import { startTriage } from './ai';

const text = (max: number) => z.string().overwrite(cleanUserText).trim().min(1).max(max);
const change = z.discriminatedUnion('kind', [
  z.strictObject({ number: numberInput, kind: z.literal('step'), body: text(300) }),
  z.strictObject({ number: numberInput, kind: z.literal('draft'), body: text(5000) }),
  z.strictObject({ number: numberInput, kind: z.literal('toggle'), id: z.uuid(), done: z.boolean() }),
  z.strictObject({ number: numberInput, kind: z.literal('remove'), id: z.uuid() }),
  z.strictObject({ number: numberInput, kind: z.literal('link'), target: numberInput }),
]);
const split = z.strictObject({ number: numberInput, message: z.uuid(), title: text(200) });

export async function readTeam(ctx: StaffContext, raw: unknown) {
  const actor = ctx.actor;
  assertCanWrite(actor);
  const number = parseInput(numberInput, raw);
  const rows = await withActor(actor, async (tx) => {
    const [source] = await tx.select({ id: tickets.ticketId, line: tickets.queue }).from(tickets).where(eq(tickets.number, number));
    if (!source || !canHandleLine(actor.staffRole, source.line)) throw new HdtError('not_found');
    return tx.select({
      id: teamItems.itemId, kind: teamItems.kind, body: teamItems.body, done: teamItems.done,
      target: tickets.number, title: tickets.title, by: teamItems.modifiedBy, at: teamItems.modifiedOn,
      own: sql<boolean>`${teamItems.createdBy} = ${actor.userId} and ${teamItems.ticketId} = ${source.id}`,
    }).from(teamItems).leftJoin(tickets, eq(tickets.ticketId,
      sql`case when ${teamItems.ticketId} = ${source.id} then ${teamItems.relatedId} else ${teamItems.ticketId} end`))
      .where(or(eq(teamItems.ticketId, source.id), eq(teamItems.relatedId, source.id)))
      .orderBy(asc(teamItems.createdOn), asc(teamItems.itemId));
  });
  const ids = rows.flatMap((r) => r.by && z.uuid().safeParse(r.by).success ? [r.by] : []);
  const names = await namesOf(actor, ids);
  return rows.map(({ by, ...row }) => ({ ...row, author: by ? names.get(by) ?? null : null }));
}

export async function changeTeam(ctx: StaffContext, raw: unknown) {
  const actor = ctx.actor;
  assertCanWrite(actor);
  const input = parseInput(change, raw);
  await withActor(actor, async (tx) => {
    const ticket = await lockAgentTicket(tx, input.number, actor);
    const ticketId = ticket.ticketId;
    if (ticket.status === 'closed' || ticket.mergedIntoId) throw new HdtError('forbidden');
    if (input.kind === 'toggle') {
      const rows = await tx.update(teamItems).set({ done: input.done }).where(and(eq(teamItems.itemId, input.id),
        eq(teamItems.ticketId, ticketId), eq(teamItems.kind, 'step'), eq(teamItems.done, !input.done))).returning({ id: teamItems.itemId });
      if (!rows.length) throw new HdtError('changed');
    } else if (input.kind === 'remove') {
      const rows = await tx.delete(teamItems).where(and(eq(teamItems.itemId, input.id), eq(teamItems.ticketId, ticketId),
        eq(teamItems.createdBy, actor.userId), inArray(teamItems.kind, ['draft','link','step']))).returning({ id: teamItems.itemId });
      if (!rows.length) throw new HdtError('not_found');
    } else if (input.kind === 'link') {
      const [target] = await tx.select({ id: tickets.ticketId, line: tickets.queue }).from(tickets)
        .where(and(eq(tickets.number, input.target), eq(tickets.orgId, ticket.orgId)));
      if (!target || target.id === ticketId || !canHandleLine(actor.staffRole, target.line)) throw new HdtError('invalid_input');
      const inserted = await tx.insert(teamItems).values({ ticketId, kind: 'link', relatedId: target.id }).onConflictDoNothing().returning({ id: teamItems.itemId });
      if (!inserted.length) throw new HdtError('changed');
    } else {
      await tx.insert(teamItems).values({ ticketId, kind: input.kind, body: input.body });
    }
    await writeAudit(tx, { action: 'ticket.team', objectType: 'ticket', objectId: ticketId, orgId: ticket.orgId,
      diff: { kind: input.kind, ...('id' in input ? { itemId: input.id } : {}), ...(input.kind === 'toggle' ? { done: input.done } : {}) } });
  });
}

export async function splitChoices(ctx: StaffContext, raw: unknown) {
  const actor = ctx.actor;
  assertCanWrite(actor);
  const number = parseInput(numberInput, raw);
  const [source] = await withActor(actor, (tx) => tx.select({ id: tickets.ticketId, org: tickets.orgId, author: tickets.authorId, line: tickets.queue })
    .from(tickets).where(and(eq(tickets.number, number), eq(tickets.senderUnconfirmed, false))));
  if (!source || !canHandleLine(actor.staffRole, source.line) || source.org === SERVICE_ORG_ID ||
      (await guestSenders([source.author])).has(source.author)) return [];
  return withActor(actor, (tx) => tx.select({ id: ticketMessages.messageId, body: ticketMessages.body, date: ticketMessages.createdOn })
    .from(ticketMessages).innerJoin(tickets, eq(ticketMessages.ticketId, tickets.ticketId))
    .leftJoin(teamItems, eq(teamItems.messageId, ticketMessages.messageId))
    .where(and(eq(tickets.ticketId, source.id), eq(tickets.authorId, source.author), eq(tickets.orgId, source.org),
      eq(tickets.senderUnconfirmed, false), eq(ticketMessages.authorId, source.author), eq(ticketMessages.authorType, 'client'),
      eq(ticketMessages.isInternal, false), sql`${teamItems.itemId} is null and length(trim(${ticketMessages.body})) between 1 and 20000`))
    .orderBy(sql`${ticketMessages.createdOn} desc`).limit(50));
}

export async function splitMessage(ctx: StaffContext, raw: unknown) {
  const actor = ctx.actor;
  assertCanWrite(actor);
  const { number, message, title } = parseInput(split, raw);
  const [source] = await withActor(actor, (tx) => tx.select({
    ticketId: tickets.ticketId, orgId: tickets.orgId, authorId: tickets.authorId, queue: tickets.queue, visibility: tickets.visibility,
    type: tickets.type, impact: tickets.impact, locale: tickets.locale, description: ticketMessages.body,
  }).from(tickets).innerJoin(ticketMessages, and(eq(tickets.ticketId, ticketMessages.ticketId), eq(tickets.orgId, ticketMessages.orgId),
    eq(tickets.authorId, ticketMessages.authorId))).where(and(eq(tickets.number, number), eq(tickets.senderUnconfirmed, false),
    eq(ticketMessages.messageId, message), eq(ticketMessages.authorType, 'client'), eq(ticketMessages.isInternal, false))));
  if (!source || !canHandleLine(actor.staffRole, source.queue) || source.orgId === SERVICE_ORG_ID ||
    !source.description.trim() || source.description.length > 20000 || (await guestSenders([source.authorId])).has(source.authorId) ||
    (await memberForStaff(ctx, source.orgId, source.authorId))?.state !== 'active') throw new HdtError('invalid_input');
  const { ticketId, queue, ...data } = source;
  const result = await createTicketForClientTx(actor, {
    ...data, title, intakeChannel: 'other', attachmentIds: [], split: { ticketId, number, message, queue },
  });
  await recordTicketSignature({ ticketId: result.ticketId, orgId: data.orgId, authorId: data.authorId, description: data.description, context: null, moduleId: null });
  await startTriage({ ticketId: result.ticketId, orgId: data.orgId });
  await wakeOutbox();
  await wakeAutomation();
  return { number: result.number };
}
