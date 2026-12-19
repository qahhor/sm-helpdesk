import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { dayNumber } from '@/i18n/format';
import { TIME_ZONE } from '@/i18n/locales';
import type { StaffActor } from '@/db/with-actor';
import { writeAudit } from '@/modules/hdc/api';
import { notifyTx } from '@/modules/hdn/api/notifications';
import {
  type CareCase,
  type CareChange,
  type CareOpen,
  careRisk,
  careTiming,
  careTransition,
  HOUR,
} from '../client-care';
import { HdtError } from '../error';
import { careCases, careEvents, careReminders, careSignals, tickets } from '../schema';

export type CareTeam = { admins: string[]; supervisors: string[]; owners: string[]; duty: string | null };
type Evidence = { kind: string; key: string; stats: Record<string, unknown> };
const digest = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex');

// Сериализация открытия и переходов одной организации, включая случай, когда строки ещё нет.
export async function lockCareTx(tx: Tx, orgId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${orgId}, 7715))`);
}

export async function activeCareTx(tx: Tx, orgId: string) {
  const [row] = await tx
    .select()
    .from(careCases)
    .where(and(eq(careCases.orgId, orgId), isNull(careCases.closedOn)));
  return row;
}

async function replay(tx: Tx, orgId: string, cmd: CareChange | CareOpen, actorId: string) {
  const [prev] = await tx
    .select()
    .from(careEvents)
    .where(and(eq(careEvents.orgId, orgId), eq(careEvents.commandId, cmd.commandId)));
  if (!prev) return null;
  if (prev.actorId !== actorId || prev.payloadHash !== digest(cmd)) throw new HdtError('changed');
  const [row] = await tx.select().from(careCases).where(eq(careCases.caseId, prev.caseId));
  return row;
}

async function event(
  tx: Tx,
  row: CareCase,
  kind: string,
  now: Date,
  actorId: string | null,
  cmd?: CareChange | CareOpen,
) {
  let ticketId = cmd?.ticketId;
  if (cmd && (cmd.ticketId || cmd.ticketNumber)) {
    const [ticket] = await tx
      .select({ id: tickets.ticketId })
      .from(tickets)
      .where(
        and(
          cmd.ticketId ? eq(tickets.ticketId, cmd.ticketId) : undefined,
          cmd.ticketNumber ? eq(tickets.number, cmd.ticketNumber) : undefined,
          eq(tickets.orgId, row.orgId),
        ),
      );
    if (!ticket) throw new HdtError('not_found');
    ticketId = ticket.id;
  }
  const details = {
    contractChecked: cmd && 'contractChecked' in cmd && cmd.contractChecked === true,
    status: row.status,
    ownerId: row.ownerId,
    nextDueOn: row.nextDueOn,
    reason: row.reasonCode,
    outcome: row.outcomeCode,
    version: row.version,
  };
  await tx.insert(careEvents).values({
    orgId: row.orgId,
    caseId: row.caseId,
    actorId,
    eventKind: kind,
    eventOn: now,
    details,
    commandId: cmd?.commandId ?? randomUUID(),
    payloadHash: cmd ? digest(cmd) : 'system',
    channel: cmd && 'channel' in cmd ? cmd.channel : null,
    note: cmd && 'note' in cmd ? cmd.note : null,
    ticketId,
  });
  await writeAudit(tx, {
    action: 'org.care_changed',
    objectType: 'organization',
    objectId: row.orgId,
    orgId: row.orgId,
    diff: { caseId: row.caseId, kind, status: row.status, ownerId: row.ownerId, version: row.version },
  });
}

async function remind(tx: Tx, row: CareCase, who: string[], kind: string, due: Date, now: Date) {
  for (const recipientId of new Set(who)) {
    const [created] = await tx
      .insert(careReminders)
      .values({ orgId: row.orgId, caseId: row.caseId, recipientId, reminderKind: kind, dueOn: due, sentOn: now })
      .onConflictDoNothing()
      .returning({ id: careReminders.reminderId });
    if (created)
      await notifyTx(tx, {
        userId: recipientId,
        kind: 'care_reminder',
        payload: { caseId: row.caseId, reason: kind === 'escalation' ? 'ceo_pending' : kind },
      });
  }
}

/** Одно уведомление за обход организации, даже если одновременно сработали несколько правил. */
async function notifyTask(tx: Tx, row: CareCase, team: CareTeam, now: Date, opened: boolean) {
  const active = await tx
    .select({ kind: careSignals.signalKind })
    .from(careSignals)
    .where(and(eq(careSignals.caseId, row.caseId), isNull(careSignals.clearedOn)));
  const risk = careRisk(active.map((s) => s.kind));
  if (row.ownerId && team.owners.includes(row.ownerId)) {
    await remind(tx, row, [row.ownerId], risk ? 'risk_task' : opened ? 'assigned' : 'signal', now, now);
  } else if (opened || risk) {
    await remind(tx, row, team.supervisors, risk ? 'risk_unassigned' : 'unassigned', now, now);
  }
}

export async function openCareTx(
  tx: Tx,
  orgId: string,
  category: string | null,
  team: CareTeam,
  now: Date,
  source: Evidence,
  manual?: { actor: StaffActor; cmd: CareOpen },
) {
  if (manual) {
    const prev = await replay(tx, orgId, manual.cmd, manual.actor.userId);
    if (prev) return prev;
  }
  const current = await activeCareTx(tx, orgId);
  let item: CareCase;
  if (current) {
    if (manual && current.ownerId && current.ownerId !== manual.actor.userId && manual.actor.staffRole !== 'admin')
      throw new HdtError('forbidden');
    const [changed] = await tx
      .update(careCases)
      .set({
        version: current.version + 1,
        ...(current.status === 'review' ? { status: 'working', nextDueOn: now } : {}),
      })
      .where(eq(careCases.caseId, current.caseId))
      .returning();
    if (!changed) throw new HdtError('changed');
    item = changed;
  } else {
    const [prev] = await tx
      .select({ id: careCases.caseId })
      .from(careCases)
      .where(eq(careCases.orgId, orgId))
      .orderBy(desc(careCases.closedOn), desc(careCases.caseId))
      .limit(1);
    const [created] = await tx
      .insert(careCases)
      .values({
        orgId,
        category,
        previousCaseId: prev?.id,
        ownerId: team.duty,
        status: team.duty ? 'contact' : 'new',
        detectedOn: now,
        contactDueOn: new Date(now.getTime() + 24 * HOUR),
        escalationOn: category === 'A' ? now : null,
        version: 1,
      })
      .returning();
    if (!created) throw new HdtError('changed');
    item = created;
    if (item.escalationOn) await remind(tx, item, team.admins, 'category_a', now, now);
  }
  await tx.insert(careSignals).values({
    orgId,
    caseId: item.caseId,
    signalKind: source.kind,
    evidenceKey: source.key,
    detectedOn: now,
    stats: source.stats,
  });
  await event(tx, item, current ? 'signal' : 'open', now, manual?.actor.userId ?? null, manual?.cmd);
  if (manual) await notifyTask(tx, item, team, now, !current);
  return item;
}

export async function changeCareTx(
  tx: Tx,
  actor: StaffActor,
  orgId: string,
  cmd: CareChange,
  team: CareTeam,
  now: Date,
) {
  const prev = await replay(tx, orgId, cmd, actor.userId);
  if (prev) return prev;
  const row = await activeCareTx(tx, orgId);
  if (!row || row.caseId !== cmd.caseId || row.version !== cmd.version) throw new HdtError('changed');
  if (
    actor.staffRole !== 'admin' &&
    (cmd.kind === 'exception' || (cmd.kind !== 'claim' && row.ownerId !== actor.userId))
  )
    throw new HdtError('forbidden');
  const patch = careTransition(row, cmd, actor.userId, now);
  if (patch.ownerId && !team.owners.includes(patch.ownerId)) throw new HdtError('invalid_input');
  if (cmd.kind === 'exception' && cmd.outcome === 'lost' && !cmd.contractChecked) throw new HdtError('invalid_input');
  if (cmd.kind === 'exception' && cmd.outcome === 'unreachable') {
    const attempts = await tx
      .select({ date: careEvents.eventOn })
      .from(careEvents)
      .where(and(eq(careEvents.caseId, row.caseId), eq(careEvents.eventKind, 'attempt')));
    if (new Set(attempts.map((x) => dayNumber(x.date, TIME_ZONE))).size < 3) throw new HdtError('invalid_input');
  }
  const [updated] = await tx
    .update(careCases)
    .set({ ...patch, version: row.version + 1 })
    .where(eq(careCases.caseId, row.caseId))
    .returning();
  if (!updated) throw new HdtError('changed');
  await event(tx, updated, cmd.kind, now, actor.userId, cmd);
  if (patch.ownerId && patch.ownerId !== actor.userId) await notifyTask(tx, updated, team, now, true);
  return updated;
}

/** Сигнал с тем же основанием остаётся активным и после закрытия дела, пока не исчезнет признак. */
export async function evaluateTx(
  tx: Tx,
  orgId: string,
  category: string | null,
  team: CareTeam,
  now: Date,
  flags: Evidence[],
  kinds: readonly string[],
) {
  const active = await tx
    .select()
    .from(careSignals)
    .where(
      and(eq(careSignals.orgId, orgId), isNull(careSignals.clearedOn), inArray(careSignals.signalKind, [...kinds])),
    );
  const same = (s: (typeof active)[number], f: Evidence) =>
    s.signalKind === f.kind && s.evidenceKey.split(':', 1)[0] === f.key;
  for (const s of active) {
    if (!flags.some((f) => same(s, f)))
      await tx.update(careSignals).set({ clearedOn: now }).where(eq(careSignals.signalId, s.signalId));
  }
  let changed: CareCase | undefined;
  let opened = false;
  for (const f of flags) {
    if (active.some((s) => same(s, f))) continue;
    // После исчезновения даже прежнее событие может стать основанием нового эпизода.
    // Идентификатор последнего эпизода отделяет его от прежнего при повторной обработке.
    const [last] = await tx
      .select({ id: careSignals.signalId })
      .from(careSignals)
      .where(and(eq(careSignals.orgId, orgId), eq(careSignals.signalKind, f.kind)))
      .orderBy(desc(careSignals.signalId))
      .limit(1);
    changed = await openCareTx(tx, orgId, category, team, now, last ? { ...f, key: f.key + ':' + last.id } : f);
    if (changed.version === 1) opened = true;
  }
  if (changed) await notifyTask(tx, changed, team, now, opened);
}

export async function dueCareTx(tx: Tx, orgId: string, category: string | null, team: CareTeam, now: Date) {
  let row = await activeCareTx(tx, orgId);
  if (!row) return;
  const orphan = !!row.ownerId && !team.owners.includes(row.ownerId);
  const assign = !row.ownerId && team.duty;
  const raised = category === 'A' && row.category !== 'A';
  if (orphan || assign || category !== row.category) {
    const [updated] = await tx
      .update(careCases)
      .set({
        category,
        version: row.version + 1,
        ...(orphan ? { ownerId: null, status: row.status === 'contact' ? 'new' : row.status } : {}),
        ...(assign ? { ownerId: assign, status: row.status === 'new' ? 'contact' : row.status } : {}),
        ...(raised ? { escalationOn: now, reportedOn: null } : {}),
      })
      .where(eq(careCases.caseId, row.caseId))
      .returning();
    if (!updated) throw new HdtError('changed');
    row = updated;
    await event(tx, row, orphan ? 'unassigned' : assign ? 'assign' : 'category', now, null);
    if (orphan) await remind(tx, row, team.supervisors, 'unassigned', now, now);
    if (assign) await notifyTask(tx, row, team, now, true);
    if (raised) await remind(tx, row, team.admins, 'category_a', now, now);
  }
  const timing = careTiming(row, now);
  const owners = row.ownerId ? [row.ownerId] : [];
  if (timing.contactSoon)
    await remind(tx, row, row.ownerId ? owners : team.supervisors, 'contact_soon', row.contactDueOn, now);
  if (timing.contactLate) await remind(tx, row, [...owners, ...team.supervisors], 'contact', row.contactDueOn, now);
  // Иногда повторный звонок назначен ровно на крайний срок первого контакта.
  const sameContact = !row.contactedOn && row.nextDueOn?.getTime() === row.contactDueOn.getTime();
  if (!sameContact && row.nextDueOn && row.nextDueOn <= now) {
    // При совмещении ролей пропуск важнее обычного напоминания о том же действии.
    if (row.ownerId && !(timing.nextLate && team.supervisors.includes(row.ownerId)))
      await remind(tx, row, owners, 'next', row.nextDueOn, now);
    if (timing.nextLate) {
      const kind = row.status === 'review' ? 'review_late' : 'action_late';
      await remind(tx, row, team.supervisors, kind, row.nextDueOn, now);
    }
  }
  if (row.escalationOn && !row.reportedOn && now.getTime() >= row.escalationOn.getTime() + HOUR / 2)
    await remind(tx, row, team.admins, 'escalation', row.escalationOn, now);
}
