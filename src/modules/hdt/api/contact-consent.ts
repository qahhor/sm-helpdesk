import 'server-only';
import * as z from 'zod';
import { and, eq, isNull } from 'drizzle-orm';
import { withActor } from '@/db/with-actor';
import { writeAudit, type StaffContext } from '@/modules/hdc/api';
import { goal, note, invalid } from '../contacts';
import { lockContacts } from '../core/contacts';
import { callMembersTx, callNumberKeysTx } from '@/modules/hdu/api/automation';
import { contactRefusals, contactEvents, contactTasks } from '../schema';
import { contactAccess, allowedOrgs } from './contacts';
import { HdtError } from '../error';
import { createHash } from 'node:crypto';

const consent = z.strictObject({
  kind: z.enum(['block', 'release']),
  orgId: z.uuid(),
  commandId: z.uuid(),
  goal,
  scope: z.enum(['goal','person','number','campaign','all']).optional(),
  target: z.uuid().optional(),
  reason: note,
  refusalId: z.uuid().optional(),
});
/** Снятие относится к конкретной записи и требует объяснения. Новый отказ не затрагивается повтором старой команды. */
export async function changeConsent(ctx: StaffContext, input: unknown) {
  const access = await contactAccess(ctx);
  const data = consent.safeParse(input);
  if (!data.success) invalid();
  const { orgId, kind, goal, commandId, reason, refusalId } = data.data;
  if (!access.team || (kind === 'release' && ctx.actor.staffRole !== 'admin')) throw new HdtError('forbidden');
  const digest = createHash('sha256').update(JSON.stringify(data.data)).digest('hex');
  await withActor(ctx.actor, async (tx) => {
    await allowedOrgs(tx, access.pilot, orgId);
    await lockContacts(tx, orgId);
    const [previous] = await tx
      .select()
      .from(contactEvents)
      .where(and(eq(contactEvents.orgId, orgId), eq(contactEvents.commandId, commandId)));
    if (previous) {
      if (previous.actorId !== ctx.actor.userId || previous.digest !== digest) throw new HdtError('changed');
      return;
    }
    const {scope='goal',target} = data.data;
    let numberKey: string | undefined;
    if(kind==='block'){
      if(Boolean(target)!==['person','number','campaign'].includes(scope)) invalid();
      if (scope === 'number') {
        numberKey = (await callNumberKeysTx(tx, [orgId], [target!])).get(orgId + '/' + target);
        if (!numberKey) invalid();
      }
      if(scope==='person' && !(await callMembersTx(tx,[orgId],[target!])).has(orgId+'/'+target)) invalid();
      if(scope==='campaign' && !(await tx.select({id:contactTasks.taskId}).from(contactTasks)
        .where(and(eq(contactTasks.orgId,orgId),eq(contactTasks.campaignId,target!))).limit(1)).length) invalid();
    }
    const [current] = await tx
      .select()
      .from(contactRefusals)
      .where(and(eq(contactRefusals.orgId, orgId), kind==='release' ? and(eq(contactRefusals.goal, goal),eq(contactRefusals.refusalId,refusalId ?? invalid()))
        : and(eq(contactRefusals.scope,scope),scope==='goal'?eq(contactRefusals.goal, goal):undefined,
            numberKey ? eq(contactRefusals.numberKey, numberKey) : target?eq(contactRefusals.target,target):isNull(contactRefusals.target)), isNull(contactRefusals.releasedOn)));
    let objectId: string;
    if (kind === 'block') {
      if (current) throw new HdtError('changed');
      const [block] = await tx.insert(contactRefusals).values({ orgId, goal, scope, target, numberKey }).returning();
      objectId = block!.refusalId;
    } else {
      if (!current || current.refusalId !== refusalId) throw new HdtError('changed');
      objectId = current.refusalId;
      await tx.update(contactRefusals).set({ releasedOn: new Date() }).where(eq(contactRefusals.refusalId, objectId));
    }
    await tx.insert(contactEvents).values({
      orgId,
      actorId: ctx.actor.userId,
      commandId,
      eventKind: kind,
      version: kind === 'block' ? 1 : 2,
      digest,
      objectId,
      details: { kind, reason, goal, scope:current?.scope ?? scope, target:current?.target ?? target },
    });
    await writeAudit(tx, {
      action: 'org.contact_changed',
      objectType: 'organization',
      objectId: orgId,
      orgId,
      diff: { kind, goal, refusalId: objectId },
    });
  });
}
