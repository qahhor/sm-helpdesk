import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { writeAudit, type StaffContext } from '@/modules/hdc/api';
import type { Tx } from '@/db/client';
import { campaigns } from '../schema';
import { type CallResolver, canDial, checkRefusal, getTask, lockContacts } from '../core/contacts';
import { contactTasks, contactEvents, contacts } from '../schema';
import { HdtError, isHdtError } from '../error';
import { contactAccess, allowedOrgs, contactCommand } from './contacts';

const request = z.strictObject({ orgId: z.uuid(), taskId: z.uuid(), version: z.number().int().positive(), commandId: z.uuid() });
type Order = z.infer<typeof request> & { userId: string; personId?: string };
type Adapter = { prepare: (order: Order) => Promise<null | (() => Promise<{ ok: boolean }>)> };

/** Точка подключения проверенного адаптера. Резерв фиксируем до обращения к АТС.
 * При обрыве связи повтор читает резерв. Неопределённый результат требует сверки. */
export async function dialForTask(
  ctx: StaffContext,
  input: unknown,
  adapter: Adapter,
  incoming?: (tx: Tx, ids: string[], now: Date) => Promise<Set<string>>,
) {
  const access = await contactAccess(ctx, true);
  const parsed = request.safeParse(input);
  if (!parsed.success) throw new HdtError('invalid_input');
  const { orgId, taskId, commandId, version } = parsed.data;
  if (!access.pilot.includes(orgId) || access.current.awayUntil || !access.allowDial)
    throw new HdtError('forbidden');
  const userId = ctx.actor.userId;
  const digest = createHash('sha256').update(JSON.stringify(parsed.data)).digest('hex');
  async function reserved(tx: Tx) {
    const [event] = await tx
      .select()
      .from(contactEvents)
      .where(and(eq(contactEvents.orgId, orgId), eq(contactEvents.commandId, commandId)));
    if (event) {
      if (event.digest !== digest || event.actorId !== userId || event.eventKind !== 'dial') throw new HdtError('changed');
      return true;
    }
    return false;
  }
  const target = await withActor(ctx.actor, async (tx) => {
    await allowedOrgs(tx, access.pilot, orgId);
    const [row] = await tx
      .select({ owner: contactTasks.ownerId, person: contactTasks.personId, campaignId: contactTasks.campaignId, contactId: contactTasks.contactId })
      .from(contactTasks)
      .where(and(eq(contactTasks.orgId, orgId), eq(contactTasks.taskId, taskId)));
    if (row?.owner !== userId) throw new HdtError('forbidden');
    return { ...row, reserved: await reserved(tx) };
  });
  // Обещание живёт отдельно от кампании, даже когда исходное задание осталось в её отчёте.
  const planned = !!target.campaignId && !target.contactId;
  if (planned && !access.allowCampaigns) throw new HdtError('forbidden');
  if (target.reserved) return 'reserved';
  const send = await adapter.prepare({ ...parsed.data, userId, personId: target.person ?? undefined });
  if (!send) throw new HdtError('not_found');
  async function enabled() {
    // Подготовка номера и резервирование могут занять время. До каждого шага проверяем актуальный допуск.
    try {
      const current = await contactAccess(ctx, true);
      return current.allowDial && !current.current.awayUntil && current.pilot.includes(orgId) && (!planned || current.allowCampaigns);
    } catch (error) {
      if (isHdtError(error) && error.code === 'forbidden') return false;
      throw error;
    }
  }
  if (!(await enabled())) throw new HdtError('forbidden');
  const fresh = await withActor(ctx.actor, async (tx) => {
    await allowedOrgs(tx, access.pilot, orgId);
    await lockContacts(tx, orgId);
    if (await reserved(tx)) return false;
    const task = await getTask(tx, orgId, taskId);
    if (task.ownerId !== userId) throw new HdtError('forbidden');
    if (task.version !== version || task.dialId) throw new HdtError('changed');
    const [active] = await tx
      .select({ id: contacts.contactId })
      .from(contacts)
      .where(and(eq(contacts.orgId, orgId), eq(contacts.status, 'open'), sql`${contacts.answers}->>'taskId' = ${taskId}`));
    if (active) throw new HdtError('changed');
    if (task.personId !== target.person || task.contactId !== target.contactId || task.campaignId !== target.campaignId) throw new HdtError('changed');
    const now = new Date();
    if (task.campaignId && !task.contactId) {
      const [row] = await tx.select({ rules: campaigns.rules }).from(campaigns).where(eq(campaigns.campaignId, task.campaignId));
      if ((row?.rules as { mode: string })?.mode === 'silent' && (!incoming || (await incoming(tx, [orgId], now)).has(orgId)))
        throw new HdtError('changed');
    }
    await canDial(tx, task, now, true, ctx.actor.staffRole);
    await tx
      .update(contactTasks)
      .set({ dialId: commandId, version: version + 1, status: 'verify', result: 'uncertain' })
      .where(eq(contactTasks.taskId, taskId));
    await tx.insert(contactEvents).values({
      orgId,
      commandId,
      actorId: userId,
      objectId: taskId,
      version: version + 1,
      digest,
      eventKind: 'dial',
      details: { kind: 'dial', taskId },
    });
    await writeAudit(tx, {
      action: 'org.contact_changed',
      objectType: 'organization',
      objectId: orgId,
      orgId,
      diff: { taskId, commandId, kind: 'dial' },
    });
    return true;
  });
  if (!fresh) return 'reserved';
  let outcome: 'accepted' | 'failed' | 'uncertain';
  try {
    const valid=await withActor(ctx.actor,async tx=>{
      await allowedOrgs(tx,access.pilot,orgId);
      const task=await getTask(tx,orgId,taskId);
      if(task.dialId!==commandId || task.ownerId!==userId || task.version!==version+1) return false;
      await checkRefusal(tx,orgId,task.goal,task.personId,task.campaignId);
      return true;
    });
    outcome = valid && (await enabled()) && (await bounded(send())).ok ? 'accepted' : 'failed';
  } catch {
    outcome = 'uncertain';
  }
  await withActor(ctx.actor, async (tx) => {
    await lockContacts(tx, orgId);
    if (outcome === 'failed') {
      await tx
        .update(contactTasks)
        .set({ result: 'failed', dialId: null, version: version + 2 })
        .where(
          and(
            eq(contactTasks.taskId, taskId),
            eq(contactTasks.orgId, orgId),
            eq(contactTasks.version, version + 1),
            eq(contactTasks.dialId, commandId),
          ),
        );
      await tx.insert(contactEvents).values({
        orgId,
        actorId: userId,
        commandId: randomUUID(),
        objectId: taskId,
        eventKind: 'dial_failed',
        version: version + 2,
        digest,
        details: { outcome: 'failed', dialId: commandId },
      });
    }
    await writeAudit(tx, {
      action: 'org.contact_changed',
      objectType: 'organization',
      objectId: orgId,
      orgId,
      diff: { taskId, commandId, kind: 'dial', outcome },
    });
  });
  return outcome;
}

async function bounded<T>(operation: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new HdtError('changed')), 15000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Повторно читаем только сделанный заказ. При отсутствии однозначной связи оставляем ручную сверку. */
export async function recoverDial(
  ctx: StaffContext,
  input: unknown,
  lookup: (requestId: string, orgId: string) => Promise<string | null>,
  answered: CallResolver,
) {
  const parsed = request.extend({ dialId: z.uuid() }).safeParse(input);
  if (!parsed.success) throw new HdtError('invalid_input');
  const { taskId, version, commandId, orgId, dialId } = parsed.data;
  const access = await contactAccess(ctx);
  const goal = await withActor(ctx.actor, async (tx) => {
    await allowedOrgs(tx, access.pilot, orgId);
    const [task] = await tx
      .select({ goal: contactTasks.goal })
      .from(contactTasks)
      .where(
        and(
          eq(contactTasks.orgId, orgId),
          eq(contactTasks.taskId, taskId),
          eq(contactTasks.ownerId, ctx.actor.userId),
          eq(contactTasks.version, version),
          eq(contactTasks.dialId, dialId),
          eq(contactTasks.status, 'verify'),
        ),
      );
    if (!task) throw new HdtError('changed');
    return task.goal;
  });
  const callId = await bounded(lookup(dialId, orgId)).catch(() => null);
  if (!callId) throw new HdtError('not_found');
  return contactCommand(ctx, { orgId, taskId, commandId, dialId, callId, goal, kind: 'start', channel: 'phone' }, answered);
}
