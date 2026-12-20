import 'server-only';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { withActor, type SystemActor } from '@/db/with-actor';
import { readSetting, writeAudit } from '@/modules/hdc/api';
import { notifyTx } from '@/modules/hdn/api/notifications';
import { careOrgsTx, staffRoster } from '@/modules/hdu/api/automation';
import { readSlaConfig } from '@/modules/hdr/api';
import { contacts, contactGates, contactTasks, tickets } from '../schema';
import { stateSchema } from '../contacts';
import { lockContacts } from '../core/contacts';
import { addWorkingMinutes } from '../sla';
import { HdtError } from '../error';
import { contactOrgIds, contactRole } from '../core/contact-scope';

type CallEnd = (tx: Tx, orgId: string, callId: string) => Promise<Date | null>;

/** Напоминания, отметки и аудит пишутся вместе под той же блокировкой, что команды оператора. */
export async function runContactDue(actor: SystemActor, now: Date, callEnded: CallEnd) {
  if (actor.type !== 'system' || actor.job !== 'care.due') throw new HdtError('forbidden');
  if ((await readSetting('cc1.enabled')) !== true) return;
  const [ids, people, operators] = await Promise.all([contactOrgIds(), staffRoster(), readSetting('cc1.operators')]);
  // Сотрудник мог остаться активным, но перейти в подразделение без доступа к контактам.
  const active = new Map(people.filter((p) => contactRole(p.role)).map((p) => [p.userId, p]));
  const leaders = people.filter((p) => p.role === 'admin' || (p.role === 'care' && p.isLead)).map((p) => p.userId);
  const allowed = (id: string) => operators === true || ['admin', 'care'].includes(active.get(id)?.role ?? '');
  if (!ids.length) return;
  // Не создаём отдельную транзакцию для каждой пустой организации в области CC1.
  const pending = await withActor(actor, async (tx) => {
    await tx.execute(sql`select set_config('app.cc1_due','1',true)`);
    const open = await tx
      .selectDistinct({ orgId: contacts.orgId })
      .from(contacts)
      .where(and(inArray(contacts.orgId, ids), eq(contacts.status, 'open')));
    const tasks = await tx
      .selectDistinct({ orgId: contactTasks.orgId })
      .from(contactTasks)
      .where(
        and(
          inArray(contactTasks.orgId, ids),
          isNull(contactTasks.finishedOn),
          sql`${contactTasks.ownerId} is not null and (
          not (${contactTasks.ownerId}::text in (select jsonb_array_elements_text(${JSON.stringify([...active.keys()])}::jsonb))) or
          (${contactTasks.remindedOn} is null and ${contactTasks.dueOn}<=${now.toISOString()}::timestamptz) or
          (${contactTasks.warnedOn} is null and ${contactTasks.warningMinutes}>0 and ${contactTasks.dueOn}>${now.toISOString()}::timestamptz and
           ${contactTasks.dueOn}<=${now.toISOString()}::timestamptz + ${contactTasks.warningMinutes} * interval '1 minute'))`,
        ),
      );
    return new Set([...open, ...tasks].map((row) => row.orgId));
  });
  for (const orgId of pending)
    await withActor(actor, async (tx) => {
      if (!(await careOrgsTx(tx, [orgId])).length) return;
      await tx.execute(sql`select set_config('app.cc1_due','1',true)`);
      await lockContacts(tx, orgId);
      const open = await tx
        .select({ contact: contacts, closed: tickets.closedOn, resolved: tickets.resolvedOn, gate: contactGates.contactId })
        .from(contacts)
        .leftJoin(contactGates, eq(contactGates.contactId, contacts.contactId))
        .leftJoin(tickets, and(eq(contacts.ticketId, tickets.ticketId), eq(tickets.orgId, orgId)))
        .where(and(eq(contacts.orgId, orgId), eq(contacts.status, 'open')));
      const calendar = open.length ? (await readSlaConfig(tx)).calendar : '24x7';
      const busy = new Set<string>();
      const audit = (diff: Record<string, unknown>) =>
        writeAudit(tx, { action: 'org.contact_changed', objectType: 'organization', objectId: orgId, orgId, diff });
      for (const { contact: c, closed, resolved, gate } of open) {
        // Восстановление контактов, начатых до миграции 0586, под блокировкой организации.
        if (c.ticketId && !gate)
          await tx.insert(contactGates).values({ orgId, contactId: c.contactId, ticketId: c.ticketId }).onConflictDoNothing();
        const answers = stateSchema.parse(c.answers);
        if (answers.taskId) busy.add(answers.taskId);
        const end = answers.wrapOn
          ? new Date(answers.wrapOn)
          : c.callId
            ? await callEnded(tx, orgId, c.callId)
            : c.channel === 'chat'
              ? (resolved ?? closed)
              : null;
        if (!end || end > now || (c.channel === 'chat' && !answers.wrapOn && end < c.startedOn)) continue;
        const reminded = new Set(answers.reminded);
        const recipients = new Set<string>();
        if (active.has(c.ownerId) && allowed(c.ownerId) && now >= addWorkingMinutes(end, 15, calendar)) recipients.add(c.ownerId);
        if (!active.has(c.ownerId) || now >= addWorkingMinutes(end, 60, calendar)) for (const id of leaders) recipients.add(id);
        for (const userId of recipients) {
          if (reminded.has(userId)) continue;
          await notifyTx(tx, { userId, kind: 'care_reminder', payload: { contactId: c.contactId, reason: 'wrap' } });
          reminded.add(userId);
        }
        if (answers.wrapOn && reminded.size === (answers.reminded?.length ?? 0)) continue;
        await tx
          .update(contacts)
          .set({ answers: { ...answers, wrapOn: end.toISOString(), reminded: [...reminded] } })
          .where(eq(contacts.contactId, c.contactId));
        await audit({ kind: 'wrap', id: c.contactId, reminders: reminded.size });
      }
      const tasks = await tx
        .select()
        .from(contactTasks)
        .where(and(eq(contactTasks.orgId, orgId), isNull(contactTasks.finishedOn)));
      for (const task of tasks) {
        const id = task.ownerId;
        if (!id) continue;
        const inactive = !active.has(id);
        if (
          !inactive &&
          allowed(id) &&
          !busy.has(task.taskId) &&
          task.warningMinutes > 0 &&
          !task.warnedOn &&
          task.dueOn > now &&
          +task.dueOn - +now <= task.warningMinutes * 60000
        ) {
          await tx.update(contactTasks).set({ warnedOn: now }).where(eq(contactTasks.taskId, task.taskId));
          await notifyTx(tx, { userId: id, kind: 'care_reminder', payload: { taskId: task.taskId, reason: 'upcoming' } });
          await audit({ kind: 'upcoming', taskId: task.taskId });
        }
        if (!inactive && (task.remindedOn || task.dueOn > now || busy.has(task.taskId) || !allowed(id))) continue;
        if (inactive && !busy.has(task.taskId)) {
          await tx
            .update(contactTasks)
            .set({ ownerId: null, version: task.version + 1, remindedOn: null })
            .where(eq(contactTasks.taskId, task.taskId));
        } else {
          if (task.remindedOn) continue;
          await tx.update(contactTasks).set({ remindedOn: now }).where(eq(contactTasks.taskId, task.taskId));
        }
        for (const userId of new Set(inactive ? leaders : [id, ...leaders]))
          await notifyTx(tx, {
            userId,
            kind: 'care_reminder',
            payload: { taskId: task.taskId, reason: inactive ? 'unassigned' : 'contact' },
          });
        await audit({ kind: inactive ? 'unassigned' : 'due', taskId: task.taskId });
      }
    });
}
