import 'server-only';
import * as z from 'zod';
import { createHash } from 'node:crypto';
import { and, desc, eq, gte, isNull, lt, notInArray, or, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import type { StaffActor } from '@/db/with-actor';
import { readSettings, writeAudit } from '@/modules/hdc/api';
import { contactIds, contactRole } from './contact-scope';
import { changeCareTx, lockCareTx, type CareTeam } from './client-care';
import { callbackDoneTx } from './calls';
import { callMembersTx, callNumberKeysTx, careOrgsTx } from '@/modules/hdu/api/automation';
import { PILOT_ORGS_SETTING } from '../pref';
import { notifyTx } from '@/modules/hdn/api/notifications';
import {
  checks,
  compatibleCampaignScriptTx,
  defaultChecklist,
  type Checklist,
  nextStep,
  scriptStatusTx,
  scriptTx,
  type Flow,
} from '@/modules/hdr/api/contact-scripts';
import { type ContactCommand, type Answers, invalid, stateSchema, validateClosure } from '../contacts';
import { callTime, windowSchema } from '../contact-window';
import { HdtError } from '../error';
import {
  campaigns,
  careCases,
  contactEvents,
  contactGates,
  contactRefusals,
  contacts,
  contactTasks,
  ticketMessages,
  tickets,
  replyDrafts,
} from '../schema';

type Task = typeof contactTasks.$inferSelect;
type CommandOf<K> = Extract<ContactCommand, { kind: K }>;
type Result = { id: string; version: number };
export type CallResolver = (
  tx: Tx,
  callId: string,
  orgId: string,
  ticketId: string | undefined,
  expected?: { personId?: string | null; since?: Date },
) => Promise<{ direction: 'in' | 'out'; startedOn: Date; answeredOn: Date | null; durationS: number | null } | null>;

export async function lockContacts(tx: Tx, orgId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${orgId}, 7759))`);
}

/** Тот же ключ, что у одиночной команды. Один запрос с общим порядком захвата для пересекающихся списков. */
export async function lockCampaignContacts(tx: Tx, ids: string[]) {
  if (!ids.length) return;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(org_id,7759))
    from (select value as org_id from jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb) order by value collate "C") ordered`);
}

async function notifyOwner(tx: Tx, task: Task) {
  if (!task.ownerId || task.finishedOn) return;
  await notifyTx(tx, { userId: task.ownerId, kind: 'care_reminder', payload: { taskId: task.taskId, reason: 'assigned' } });
}

export async function newTask(
  tx: Tx,
  orgId: string,
  goal: string,
  note: string,
  dueOn: Date,
  ownerId: string | null,
  source: Omit<TaskInput, 'orgId' | 'goal' | 'note' | 'dueOn' | 'ownerId'> = {},
) {
  const [row] = await insertTasks(tx, [{ orgId, goal, note, dueOn, ownerId, ...source }]);
  if (!row) throw new HdtError('changed');
  return row;
}

type TaskInput = Pick<Task, 'orgId' | 'goal' | 'note' | 'dueOn' | 'ownerId'> & {
  contactId?: string;
  actionOnly?: boolean;
  campaignId?: string;
  personId?: string;
  contactLanguage?: string;
  warningMinutes?: number;
};
export async function insertTasks(tx: Tx, inputs: TaskInput[]) {
  const rows = await tx
    .insert(contactTasks)
    .values(
      inputs.map((input) => ({
        ...input,
        initialDueOn: input.dueOn,
        originId: input.contactId,
        attempts: 0,
        version: 1,
        status: input.contactId ? 'scheduled' : 'ready',
      })),
    )
    .returning();
  if (rows.length !== inputs.length) throw new HdtError('changed');
  for (const row of rows) await notifyOwner(tx, row);
  return rows;
}

export async function getTask(tx: Tx, orgId: string, id: string) {
  const [row] = await tx
    .select()
    .from(contactTasks)
    .where(and(eq(contactTasks.taskId, id), eq(contactTasks.orgId, orgId)))
    .for('update');
  if (!row) throw new HdtError('not_found');
  if (row.finishedOn) throw new HdtError('changed');
  return row;
}

/** При отсутствии номера или смене ключа требуется ручная сверка. */
export function numberBlocked(flags: Set<string | null> | undefined, key?: string) {
  if (!flags?.size) return false;
  if (!key || flags.has(key)) return true;
  const prefix = key.slice(0, 17);
  return [...flags].some(flag => !flag?.startsWith(prefix));
}

export async function checkRefusal(tx: Tx, orgId: string, goal: string, person?:string|null, campaign?:string|null) {
  const flags = await tx
    .select({ scope: contactRefusals.scope, key: contactRefusals.numberKey })
    .from(contactRefusals)
    .where(and(eq(contactRefusals.orgId, orgId), or(
      eq(contactRefusals.scope,'number'),eq(contactRefusals.scope,'all'),and(eq(contactRefusals.scope,'goal'),eq(contactRefusals.goal, goal)),
      and(eq(contactRefusals.scope,'person'), person ? eq(contactRefusals.target,person) : undefined),
      campaign ? and(eq(contactRefusals.scope,'campaign'),eq(contactRefusals.target,campaign)) : undefined
    ), isNull(contactRefusals.releasedOn)));
  if (!flags.length) return;
  if (!person || flags.some(flag => flag.scope !== 'number')) throw new HdtError('forbidden');
  const key = (await callNumberKeysTx(tx, [orgId], [person])).get(orgId + '/' + person);
  if (numberBlocked(new Set(flags.map(flag => flag.key)), key)) throw new HdtError('forbidden');
}

async function checkCapacity(tx: Tx, task: Task, ownerId: string) {
  if (!task.campaignId || ownerId === task.ownerId) return;
  const [campaign] = await tx.select().from(campaigns).where(eq(campaigns.campaignId, task.campaignId)).for('share');
  if (!campaign) throw new HdtError('not_found');
  const rules = campaign.rules as { team: string[]; limit: number; capacities?: Record<string, number> };
  const team = rules.team;
  const limit = rules.capacities?.[ownerId] ?? rules.limit;
  if (team.length && !team.includes(ownerId)) throw new HdtError('forbidden');
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}, 7760))`);
  const work = await tx
    .select({ id: contactTasks.taskId })
    .from(contactTasks)
    .where(and(eq(contactTasks.ownerId, ownerId), isNull(contactTasks.finishedOn)))
    .limit(limit);
  if (work.length >= limit) throw new HdtError('changed');
}

async function retryRules(tx: Tx, task: Task) {
  const [campaign] = task.campaignId ? await tx.select({ rules: campaigns.rules }).from(campaigns)
    .where(eq(campaigns.campaignId, task.campaignId)) : [];
  const rules = campaign?.rules as { attempts?: number; hours?: number; success?: string; ends?: string } | undefined;
  return { attempts: rules?.attempts ?? 3, delay: (rules?.hours ?? 24) * 3600000, success: rules?.success,
    ends: rules?.ends ? +new Date(rules.ends) : Infinity };
}

async function campaignWindow(tx: Tx, task: Task) {
  if (!task.campaignId) return;
  const [row] = await tx.select({ rules: campaigns.rules }).from(campaigns).where(eq(campaigns.campaignId, task.campaignId));
  if (!row) throw new HdtError('not_found');
  return windowSchema.optional().parse((row.rules as { window?: unknown }).window);
}

export async function canDial(tx: Tx, task: Task, now: Date, dial = true, line?: string) {
  // Участник мог потерять доступ после импорта или назначения задания.
  // Продолжать уже состоявшийся разговор можно, новый контакт с ним начинать нельзя.
  if (task.personId && !(await callMembersTx(tx, [task.orgId], [task.personId])).has(task.orgId + '/' + task.personId))
    throw new HdtError('changed');
  if (dial && task.actionOnly) invalid();
  if (dial && +callTime(now, await campaignWindow(tx, task)) !== +now) invalid();
  // До согласованного времени разрешена передача задания, набор остаётся закрыт.
  if (task.status === 'verify' || (dial && task.status === 'scheduled' && task.dueOn > now)) invalid();
  if (task.campaignId && !task.contactId) {
    const [campaign] = await tx.select().from(campaigns).where(eq(campaigns.campaignId, task.campaignId)).for('share');
    if (campaign?.status !== 'active') invalid();
    const period = campaign.rules as { starts?: string; ends?: string };
    if (dial && ((period.starts && new Date(period.starts) > now) || (period.ends && new Date(period.ends) <= now))) invalid();
    const pinned = (campaign.rules as { scriptId?: string }).scriptId;
    if (dial && pinned) {
      const [org] = await careOrgsTx(tx, [task.orgId]);
      if (
        !org ||
        !line ||
        !(await compatibleCampaignScriptTx(tx, pinned, task.goal, { line, category: org.category, due: task.dueOn }))
      )
        throw new HdtError('changed');
    }
    const [risk] = await tx
      .select({ id: careCases.caseId })
      .from(careCases)
      .where(and(eq(careCases.orgId, task.orgId), isNull(careCases.closedOn)))
      .limit(1);
    if (risk) throw new HdtError('changed');
    if ((campaign.rules as { mode: string }).mode === 'silent') {
      const [inbound] = await tx
        .select({ id: tickets.ticketId })
        .from(tickets)
        .where(
          and(
            eq(tickets.orgId, task.orgId),
            notInArray(tickets.source, ['staff', 'test']),
            isNull(tickets.mergedIntoId),
            gte(tickets.createdOn, new Date(+now - 30 * 86400000)),
            lt(tickets.createdOn, now),
          ),
        )
        .limit(1);
      const [reply] = await tx
        .select({ id: ticketMessages.messageId })
        .from(ticketMessages)
        .innerJoin(tickets, eq(tickets.ticketId, ticketMessages.ticketId))
        .where(
          and(
            eq(ticketMessages.orgId, task.orgId),
            eq(ticketMessages.authorType, 'client'),
            eq(ticketMessages.isInternal, false),
            notInArray(tickets.source, ['test']),
            gte(ticketMessages.createdOn, new Date(+now - 30 * 86400000)),
            lt(ticketMessages.createdOn, now),
          ),
        )
        .limit(1);
      const [organization] = await careOrgsTx(tx, [task.orgId]);
      if (inbound || reply || organization?.category !== 'A') throw new HdtError('changed');
    }
  }
  await checkRefusal(tx, task.orgId, task.goal,task.personId,task.campaignId);
}

/** Настройки читаем до транзакции сотрудника, список пилота не отдаём в клиент. */
export async function chatPilot(actor: StaffActor) {
  if (!contactRole(actor.staffRole)) return [];
  const settings = await readSettings(['cc1.enabled', 'cc1.operators', 'cc1.org_ids', PILOT_ORGS_SETTING]);
  if (
    settings.get('cc1.enabled') !== true ||
    (!['admin', 'care'].includes(actor.staffRole) && settings.get('cc1.operators') !== true)
  )
    return [];
  return contactIds(settings);
}

type ChatRef = { orgId: string; ticketId: string };
export async function guardContactTx(tx: Tx, ticket: ChatRef, pilot: string[]) {
  if (!pilot.includes(ticket.orgId)) return;
  await lockContacts(tx, ticket.orgId);
  const [item] = await tx
    .select({ id: contacts.contactId })
    .from(contacts)
    .where(and(eq(contacts.orgId, ticket.orgId), eq(contacts.ticketId, ticket.ticketId), eq(contacts.status, 'open')))
    .limit(1);
  if (item) throw new HdtError('contact_incomplete');
  const [gate] = await tx
    .select({ id: contactGates.ticketId })
    .from(contactGates)
    .where(and(eq(contactGates.ticketId, ticket.ticketId), eq(contactGates.orgId, ticket.orgId)))
    .limit(1);
  if (gate) throw new HdtError('contact_incomplete');
}

/** Вызывается только после блокировки обращения и проверки прав на линию. */
export async function takeChatTx(tx: Tx, actor: StaffActor, ticket: ChatRef, pilot: string[]) {
  const { orgId, ticketId } = ticket;
  if (!pilot.includes(orgId)) return;
  const [source] = await tx.select({ channel: tickets.source }).from(tickets).where(eq(tickets.ticketId, ticketId));
  if (!source || !['chat', 'telegram', 'whatsapp', 'widget_web', 'widget_mobile'].includes(source.channel)) return;
  if (!(await careOrgsTx(tx, [orgId])).length) return;
  await lockContacts(tx, orgId);
  const item = await begin(
    tx,
    actor,
    { orgId, ticketId, commandId: crypto.randomUUID(), kind: 'start', goal: 'help', channel: 'chat' },
    new Date(),
    undefined,
    true,
  );
  if (!item) return;
  await tx.insert(contactEvents).values({
    orgId,
    actorId: actor.userId,
    commandId: crypto.randomUUID(),
    eventKind: 'start',
    digest: createHash('sha256').update(item.id).digest('hex'),
    objectId: item.id,
    version: 1,
    details: { kind: 'start', automatic: true, ticketId },
  });
  await writeAudit(tx, {
    action: 'org.contact_changed',
    objectType: 'organization',
    objectId: orgId,
    orgId,
    diff: { ...item, kind: 'start', automatic: true },
  });
}

async function selectedScript(
  tx: Tx,
  actor: StaffActor,
  goal: CommandOf<'start'>['goal'],
  ref: { ticketId?: string | null; orgId: string; channel: string },
  direction?: string,
  campaignScriptId?: string,
  manualScriptId?: string,
) {
  const [ticket] = ref.ticketId
    ? await tx
        .select({ moduleId: tickets.moduleId, ticketType: tickets.type })
        .from(tickets)
        .where(and(eq(tickets.ticketId, ref.ticketId), eq(tickets.orgId, ref.orgId)))
    : [];
  const [org] = await careOrgsTx(tx, [ref.orgId]);
  return scriptTx(tx, goal, {
    ...ticket,
    campaignScriptId,
    manualScriptId,
    onConflict: async (owners) => {
      for (const userId of owners)
        await notifyTx(tx, { userId, kind: 'care_reminder', payload: { reason: 'script_conflict', goal } });
    },
    category: org?.category,
    channel: ref.channel,
    line: actor.staffRole,
    direction: ref.channel === 'chat' ? 'in' : direction,
  });
}

async function begin(tx: Tx, actor: StaffActor, cmd: CommandOf<'start'>, now: Date, resolve?: CallResolver, automatic = false) {
  if (cmd.channel === 'chat' && (!cmd.ticketId || cmd.callId || cmd.taskId)) invalid();
  if (cmd.channel === 'phone' && !cmd.taskId && !cmd.callId) await checkRefusal(tx, cmd.orgId, cmd.goal);
  if (cmd.ticketId) {
    const [ticket] = await tx
      .select({ id: tickets.ticketId, assignee: tickets.assigneeId })
      .from(tickets)
      .where(and(eq(tickets.ticketId, cmd.ticketId), eq(tickets.orgId, cmd.orgId), isNull(tickets.mergedIntoId)))
      .for('share');
    if (!ticket) throw new HdtError('not_found');
    if (!automatic && !['admin', 'care'].includes(actor.staffRole) && ticket.assignee !== actor.userId)
      throw new HdtError('forbidden');
  }
  if (cmd.dialId && !cmd.taskId) invalid();
  let personId: string | null = null;
  let since: Date | undefined;
  let pinned: string | undefined;
  if (cmd.taskId) {
    const task = await getTask(tx, cmd.orgId, cmd.taskId);
    if (task.ownerId !== actor.userId || task.goal !== cmd.goal) throw new HdtError('forbidden');
    personId = task.personId;
    if (task.dialId) {
      if (!cmd.callId || cmd.dialId !== task.dialId || task.status !== 'verify') throw new HdtError('changed');
      const [reservation] = await tx
        .select({ at: contactEvents.createdOn })
        .from(contactEvents)
        .where(
          and(
            eq(contactEvents.orgId, task.orgId),
            eq(contactEvents.commandId, task.dialId),
            eq(contactEvents.eventKind, 'dial'),
            eq(contactEvents.actorId, actor.userId),
            eq(contactEvents.objectId, task.taskId),
          ),
        );
      if (!reservation) throw new HdtError('changed');
      since = reservation.at;
    } else {
      if (cmd.dialId) invalid();
      await canDial(tx, task, now, true, actor.staffRole);
    }
    if (task.campaignId && !task.contactId) {
      const [campaign] = await tx
        .select({ rules: campaigns.rules })
        .from(campaigns)
        .where(eq(campaigns.campaignId, task.campaignId));
      pinned = (campaign?.rules as { scriptId?: string })?.scriptId;
    }
  }
  const call = cmd.callId ? await resolve?.(tx, cmd.callId, cmd.orgId, cmd.ticketId, { personId, since }) : undefined;
  const direction = call?.direction ?? (!cmd.callId && cmd.taskId ? 'out' : undefined);
  if (cmd.callId && !direction) throw new HdtError('not_found');
  if (cmd.taskId && direction !== 'out') invalid();
  if (cmd.ticketId && call) await callbackDoneTx(tx, cmd.ticketId, call, call);
  const condition = or(
    cmd.callId ? eq(contacts.callId, cmd.callId) : undefined,
    cmd.taskId ? and(eq(contacts.status, 'open'), sql`${contacts.answers}->>'taskId' = ${cmd.taskId}`) : undefined,
    cmd.channel === 'chat'
      ? and(eq(contacts.ticketId, cmd.ticketId!), eq(contacts.status, 'open'), eq(contacts.channel, 'chat'))
      : undefined,
  );
  if (condition) {
    const [other] = await tx
      .select()
      .from(contacts)
      .where(and(eq(contacts.orgId, cmd.orgId), condition));
    if (other && automatic) return null;
    if (other) throw new HdtError('already_taken');
  }
  const script = await selectedScript(tx, actor, cmd.goal, cmd, direction ?? undefined, pinned);
  if (pinned && script.scriptId !== pinned) throw new HdtError('changed');
  const [question] =
    cmd.ticketId && cmd.channel === 'chat'
      ? await tx
          .select({ id: ticketMessages.messageId })
          .from(ticketMessages)
          .where(
            and(
              eq(ticketMessages.orgId, cmd.orgId),
              eq(ticketMessages.ticketId, cmd.ticketId),
              eq(ticketMessages.authorType, 'client'),
              eq(ticketMessages.isInternal, false),
            ),
          )
          .orderBy(desc(ticketMessages.createdOn), desc(ticketMessages.messageId))
          .limit(1)
      : [];
  if (automatic && cmd.ticketId && cmd.channel === 'chat') {
    // Дополнение сотрудника к закрытому диалогу не является новым вопросом клиента.
    const [prior] = await tx
      .select({ id: contacts.contactId })
      .from(contacts)
      .where(
        and(
          eq(contacts.orgId, cmd.orgId),
          eq(contacts.ticketId, cmd.ticketId),
          eq(contacts.channel, 'chat'),
          eq(contacts.status, 'closed'),
          question
            ? sql`${contacts.endedOn} >= (select created_on from hdt_ticket_messages where message_id=${question.id}::uuid and ticket_id=${cmd.ticketId}::uuid)`
            : undefined,
        ),
      )
      .limit(1);
    if (prior) return null;
  }
  const answers: Answers = {
    rulesVersion: 'strictEvidence' in script && script.strictEvidence ? 4 : 3,
    questionId: question?.id,
    path: [],
    checked: [],
    marks: {},
    participants: [actor.userId],
    taskId: cmd.taskId,
    direction: direction ?? undefined,
  };
  const [item] = await tx
    .insert(contacts)
    .values({
      orgId: cmd.orgId,
      ownerId: actor.userId,
      ticketId: cmd.ticketId,
      callId: cmd.callId,
      // Первая реплика получает время начала той же транзакции в PostgreSQL.
      startedOn: call?.startedOn ?? (automatic ? sql`transaction_timestamp()` : now),
      channel: cmd.channel,
      goal: cmd.goal,
      script,
      answers,
      status: 'open',
      version: 1,
    })
    .onConflictDoNothing()
    .returning();
  if (!item) {
    if (automatic) return null;
    throw new HdtError('already_taken');
  }
  return { id: item.contactId, version: 1 };
}

async function editContact(
  tx: Tx,
  actor: StaffActor,
  cmd: CommandOf<'save' | 'transfer' | 'finish' | 'changeScript' | 'ended' | 'insert'>,
  now: Date,
  locked?: typeof contacts.$inferSelect,
) {
  const row = locked ?? (await tx
    .select()
    .from(contacts)
    .where(and(eq(contacts.orgId, cmd.orgId), eq(contacts.contactId, cmd.id)))
    .for('update'))[0];
  if (!row) throw new HdtError('not_found');
  if (row.version !== cmd.version || row.status !== 'open') throw new HdtError('changed');
  if (row.ownerId !== actor.userId && !(cmd.kind === 'transfer' && actor.staffRole === 'admin')) throw new HdtError('forbidden');
  const version = row.version + 1;
  const current = stateSchema.parse(row.answers);
  const script = row.script as { scriptId: string | null; revision: number; steps: Flow; checklist?: Checklist };
  const patch: Partial<typeof row> = { version };
  const progress = cmd.kind === 'save' ? cmd : 'progress' in cmd ? cmd.progress : undefined;
  if (progress) {
    if (row.ownerId !== actor.userId) throw new HdtError('forbidden');
    if (cmd.kind === 'insert') {
      // Разрешён только показанный текст. Новая ветка требует повторного предпросмотра.
      if (!current.checked.includes('identity')) throw new HdtError('forbidden');
      if (JSON.stringify(progress.path) !== JSON.stringify(current.path)) throw new HdtError('changed');
    }
    try {
      nextStep(script.steps, progress.path);
    } catch {
      invalid();
    }
    const config = script.checklist ?? defaultChecklist;
    if (progress.surveySkip && config.survey !== 'conditional') invalid();
    const proof = progress.agreementMessage === undefined ? current.agreementMessage : progress.agreementMessage;
    if (proof) {
      if (!row.ticketId || row.channel !== 'chat' || progress.skips?.agreement) invalid();
      const [message] = await tx.select({ id: ticketMessages.messageId }).from(ticketMessages).where(and(
        eq(ticketMessages.orgId, row.orgId), eq(ticketMessages.ticketId,row.ticketId),
        eq(ticketMessages.messageId,proof),eq(ticketMessages.authorType,'staff'),
        eq(ticketMessages.isInternal,false),eq(ticketMessages.isAuto,false),
        eq(ticketMessages.authorId,proof === current.agreementMessage ? current.marks.agreement?.author ?? actor.userId : actor.userId),
        gte(ticketMessages.createdOn,row.startedOn),
      ));
      if (!message) invalid();
      if (!progress.checked.includes('agreement')) progress.checked.push('agreement');
    }
    if (row.ticketId && !progress.checked.includes('survey') && !progress.surveySkip) {
      const [rated] = await tx.select({score:tickets.csatScore}).from(tickets)
        .where(and(eq(tickets.orgId,row.orgId),eq(tickets.ticketId,row.ticketId)));
      if(rated?.score != null) progress.checked.push('survey');
    }
    const marks = Object.fromEntries(
      progress.checked.map((key) => [key, current.marks[key] ?? { author: actor.userId, at: now.toISOString() }]),
    );
    if (proof !== current.agreementMessage && progress.checked.includes('agreement'))
      marks.agreement = { author: actor.userId, at: now.toISOString() };
    const identityMethod = progress.checked.includes('identity')
      ? (progress.identityMethod ?? current.identityMethod)
      : undefined;
    if (progress.checked.includes('identity') && !identityMethod && !current.checked.includes('identity')) invalid();
    if (progress.recording && row.channel !== 'phone') invalid();
    if (progress.recording === 'told' && (current.recording === 'none' || current.recording === 'denied')) invalid();
    if (progress.recording && progress.recording !== current.recording)
      marks.recording = { author: actor.userId, at: now.toISOString() };
    else if (current.marks.recording) marks.recording = current.marks.recording;
    if (identityMethod && current.identityMethod !== identityMethod)
      marks.identity = { author: actor.userId, at: now.toISOString() };
    if (progress.surveySkip && progress.checked.includes('survey')) invalid();
    if (progress.surveySkip)
      marks.surveySkip =
        current.surveySkip === progress.surveySkip && current.marks.surveySkip
          ? current.marks.surveySkip
          : { author: actor.userId, at: now.toISOString() };
    for (const key of checks)
      if (progress.skips?.[key]) {
        if (key === 'identity' || key === 'survey' || config[key] !== 'conditional' || progress.checked.includes(key)) invalid();
        const mark = 'skip.' + key;
        marks[mark] =
          current.skips?.[key] === progress.skips[key] && current.marks[mark]
            ? current.marks[mark]
            : { author: actor.userId, at: now.toISOString() };
      }
    const staleFrom = current.path.findIndex((answer, index) => answer !== progress.path[index]);
    if (staleFrom >= 0) {
      current.previous = [
        ...(current.previous ?? []),
        { path: current.path, revision: script.revision, at: now.toISOString(), staleFrom },
      ].slice(-20);
    }
    const entries = current.entries ?? [];
    if (staleFrom >= 0) for (const entry of entries) if (entry.index >= staleFrom) entry.stale = true;
    const capture = progress.capture;
    if (capture && staleFrom < 0) {
      const here = nextStep(script.steps, current.path);
      if (!('step' in here) || capture.key !== here.step.key || (capture.skip && capture.text)) invalid();
      if (capture.text) {
        const input = here.step.input;
        if ((input === 'date' && !z.iso.date().safeParse(capture.text).success) ||
            (input === 'datetime-local' && !z.iso.datetime({offset:true}).safeParse(capture.text+':00+05:00').success) ||
            (input === 'ticket' && !/^[1-9][0-9]{0,8}$/.test(capture.text)) ||
            (input === 'number' && !/^-?\d+(\.\d+)?$/.test(capture.text)) ||
            (input === 'staff' && !z.uuid().safeParse(capture.text).success)) invalid();
      }
      const index = current.path.length;
      const previous = entries.find(e => e.index === index && !e.stale);
      if (previous?.answer !== capture.text || previous.skip !== capture.skip) {
        if (previous) previous.stale = true;
        if (capture.text || capture.skip) entries.push({
          index, key: capture.key, answer: capture.text, skip: capture.skip, author: actor.userId,
          at: now.toISOString(), stale: false, revision: script.revision,
        });
      }
    }
    Object.assign(current, {
      entries: entries.slice(-100),
      agreementMessage: proof,
      recording: progress.recording ?? current.recording,
      feedback: progress.feedback ?? current.feedback,
      questions: progress.questions ?? current.questions,
      draft: progress.draft ?? current.draft,
      path: progress.path,
      checked: progress.checked,
      identityMethod,
      marks,
      surveySkip: progress.surveySkip,
      skips: progress.skips,
    });
  }

  if (cmd.kind === 'insert') {
    if (row.channel !== 'chat' || !row.ticketId || !current.checked.includes('identity') || current.wrapOn)
      throw new HdtError('forbidden');
    if (script.scriptId && (await scriptStatusTx(tx, script.scriptId)) === 'revoked') throw new HdtError('changed');
    const step = nextStep(script.steps, current.path);
    if (!('step' in step)) invalid();
    const prompt = step.step.prompt[cmd.locale];
    const [saved] = await tx
      .insert(replyDrafts)
      .values({ ticketId: row.ticketId, userId: actor.userId, body: prompt, isInternal: false })
      .onConflictDoUpdate({
        target: [replyDrafts.ticketId, replyDrafts.userId],
        set: { body: sql`${replyDrafts.body} || chr(10) || ${prompt}` },
        setWhere: and(eq(replyDrafts.isInternal, false), sql`length(${replyDrafts.body})+length(${prompt}::text)<20000`),
      })
      .returning({ ticketId: replyDrafts.ticketId });
    if (!saved) throw new HdtError('changed');
    if (progress) patch.answers = current;
  } else if (cmd.kind === 'ended') {
    if (current.wrapOn) throw new HdtError('changed');
    patch.answers = { ...current, wrapOn: now.toISOString() };
  } else if (cmd.kind === 'changeScript') {
    if (current.taskId && row.goal !== cmd.goal) invalid();
    if (row.channel === 'phone' && row.goal !== cmd.goal && current.direction !== 'in')
      await checkRefusal(tx, row.orgId, cmd.goal);
    patch.goal = cmd.goal;
    patch.script = await selectedScript(tx, actor, cmd.goal, row, current.direction, undefined, cmd.manualScriptId);
    const replacement = patch.script as { steps: Flow };
    const matching = current.entries?.map(entry => {
      const step = replacement.steps.find(s => s.key === entry.key);
      const original = script.steps.find(s => s.key === entry.key);
      return { ...entry, stale: entry.stale || !step || !original || replacement.steps.slice(0, entry.index + 1).some((s,i) =>
        JSON.stringify(s) !== JSON.stringify(script.steps[i])) || replacement.steps[entry.index]?.key !== entry.key };
    });
    patch.answers = {
      ...current,
      entries: matching,
      rulesVersion: (patch.script as {strictEvidence?:boolean}).strictEvidence ? 4:3,
      path: [],
      skips: undefined,
      surveySkip: undefined,
      marks: Object.fromEntries(Object.entries(current.marks).filter(([k]) => current.checked.some((c) => c === k))),
      previous: [...(current.previous ?? []), { path: current.path, revision: script.revision, at: now.toISOString() }].slice(
        -20,
      ),
      reason: cmd.reason,
    };
  } else if (cmd.kind === 'transfer') {
    if (cmd.ownerId === row.ownerId) invalid();
    patch.ownerId = cmd.ownerId;
    patch.answers = {
      ...current,
      participants: [...new Set([...current.participants, cmd.ownerId])],
      handoff: cmd.note ? { author: actor.userId, recipient: cmd.ownerId, at: now.toISOString(), note: cmd.note } : undefined,
    };
    if (current.taskId) {
      const task = await getTask(tx, row.orgId, current.taskId);
      await checkCapacity(tx, task, cmd.ownerId);
      await tx
        .update(contactTasks)
        .set({ ownerId: cmd.ownerId, version: task.version + 1 })
        .where(eq(contactTasks.taskId, task.taskId));
      await notifyOwner(tx, { ...task, ownerId: cmd.ownerId });
    }
  } else {
    if (script.scriptId && (await scriptStatusTx(tx, script.scriptId)) === 'revoked') throw new HdtError('changed');
    if (cmd.kind === 'save') {
      patch.answers = { ...current, reason: cmd.reason };
    } else {
      const reason = cmd.reason ?? null;
      validateClosure(
        cmd.outcome,
        checks.filter(
          (k) =>
            current.checked.includes(k) ||
            (k !== 'identity' &&
              ((script.checklist ?? defaultChecklist)[k] === 'recommended' ||
                ((script.checklist ?? defaultChecklist)[k] === 'conditional' &&
                  !!(k === 'survey' ? current.surveySkip : current.skips?.[k])))),
        ),
        reason,
        !!cmd.promise && !!cmd.due,
      );
      const step = nextStep(script.steps, current.path);
      if (cmd.outcome === 'resolved' && (!('outcome' in step) || step.outcome !== 'resolved')) invalid();
      if (
        Boolean(cmd.promise) !== Boolean(cmd.due) ||
        (cmd.due && cmd.due <= now) ||
        (!cmd.promise && cmd.ownerId && cmd.ownerId !== actor.userId)
      )
        invalid();
      if (cmd.outcome === 'resolved' && current.feedback !== 'confirmed') invalid();
      if (cmd.outcome === 'resolved' && current.entries?.some(e => !e.stale && e.skip)) invalid();
      if (current.questions?.trim() && !cmd.promise && !cmd.actions?.length && !cmd.care) invalid();
      if (cmd.actions?.length && (['wrong','refused','spam','missed'].includes(cmd.outcome) ||
          cmd.actions.some(a => a.due <= now))) invalid();
      patch.status = 'closed';
      if (cmd.outcome === 'refused' && row.channel === 'phone') {
        await tx.insert(contactRefusals).values({ orgId: row.orgId, goal: row.goal }).onConflictDoNothing();
      }
      patch.summary = cmd.summary;
      patch.outcome = cmd.outcome;
      patch.endedOn = now;
      patch.answers = { ...current, draft: undefined, reason: reason ?? undefined };
      if (current.taskId) {
        const task = await getTask(tx, row.orgId, current.taskId);
        if (task.ownerId !== actor.userId) throw new HdtError('changed');
        if (cmd.due && +callTime(cmd.due, await campaignWindow(tx, task)) !== +cmd.due) invalid();
        if (cmd.ownerId && cmd.ownerId !== task.ownerId) await checkCapacity(tx, task, cmd.ownerId);
        const repeat = Boolean(cmd.promise);
        const policy = await retryRules(tx, task);
        const retryAt = callTime(new Date(+now + policy.delay), await campaignWindow(tx,task));
        const retry = cmd.outcome === 'missed' && !repeat && task.attempts + 1 < policy.attempts && +retryAt < policy.ends;
        const success = cmd.outcome === 'resolved' && (policy.success !== 'verified' || current.feedback === 'confirmed');
        const status =
          repeat || retry
            ? 'scheduled'
            : success
              ? 'done'
              : cmd.outcome === 'refused'
                ? 'cancelled'
                : 'verify';
        const [updated] = await tx
          .update(contactTasks)
          .set({
            status,
            // Недозвон не превращает плановое задание в обещание вне кампании.
            contactId: cmd.outcome === 'missed' && !repeat ? task.contactId : cmd.id,
            originId: task.originId ?? task.contactId ?? (repeat ? cmd.id : null),
            version: task.version + 1,
            result: cmd.outcome,
            attempts: task.attempts + 1,
            note: cmd.promise ?? task.note,
            ownerId: cmd.ownerId ?? actor.userId,
            dueOn: retry ? retryAt : (cmd.due ?? task.dueOn),
            remindedOn: null,
            dialId: null,
            finishedOn: ['done', 'cancelled'].includes(status) ? now : null,
          })
          .where(eq(contactTasks.taskId, task.taskId))
          .returning();
        if (repeat || retry) await notifyOwner(tx, updated!);
        await writeAudit(tx, {
          action: 'org.contact_changed',
          objectType: 'organization',
          objectId: row.orgId,
          orgId: row.orgId,
          diff: { taskId: task.taskId, version: task.version + 1, status },
        });
      } else if (cmd.promise && cmd.due) {
        await newTask(tx, row.orgId, row.goal, cmd.promise, cmd.due, cmd.ownerId ?? actor.userId, { contactId: cmd.id });
      }
    }
  }
  await tx.update(contacts).set(patch).where(eq(contacts.contactId, cmd.id));
  return { id: cmd.id, version };
}

async function editTask(
  tx: Tx,
  actor: StaffActor,
  cmd: CommandOf<'claim' | 'setPerson' | 'assign' | 'reschedule' | 'attempt' | 'fulfil' | 'cancel'>,
  now: Date,
  manager: boolean,
) {
  const task = await getTask(tx, cmd.orgId, cmd.id);
  if (task.version !== cmd.version) throw new HdtError('changed');
  const [active] = await tx
    .select({ id: contacts.contactId })
    .from(contacts)
    .where(and(eq(contacts.orgId, cmd.orgId), eq(contacts.status, 'open'), sql`${contacts.answers}->>'taskId' = ${cmd.id}`));
  if (active) throw new HdtError('changed');
  if (cmd.kind !== 'claim' && task.ownerId !== actor.userId && !manager) throw new HdtError('forbidden');
  const patch: Partial<Task> = { version: task.version + 1 };
  if (cmd.kind === 'claim') {
    await canDial(tx, task, now, false);
    if (task.ownerId) throw new HdtError('already_taken');
    await checkCapacity(tx, task, actor.userId);
    patch.ownerId = actor.userId;
  } else if (cmd.kind === 'setPerson') {
    if (task.personId || task.dialId || task.status === 'verify') throw new HdtError('changed');
    const activeMembers = await callMembersTx(tx, [task.orgId], [cmd.personId]);
    if (!activeMembers.has(task.orgId + '/' + cmd.personId)) invalid();
    patch.personId = cmd.personId;
  } else if (cmd.kind === 'assign') {
    if (!manager) throw new HdtError('forbidden');
    if (task.campaignId) await canDial(tx, task, now, false);
    await checkCapacity(tx, task, cmd.ownerId);
    patch.ownerId = cmd.ownerId;
  } else if (cmd.kind === 'fulfil') {
    if (task.ownerId !== actor.userId) throw new HdtError('forbidden');
    if (!task.actionOnly || !task.originId || task.campaignId || task.dialId || task.status === 'verify') invalid();
    patch.status = 'done';
    patch.finishedOn = now;
    patch.completion = cmd.reason;
  } else if (cmd.kind === 'reschedule') {
    if (cmd.due <= now || (task.status === 'verify' && !manager)) invalid();
    if (!task.actionOnly) await checkRefusal(tx,task.orgId,task.goal,task.personId,task.campaignId);
    if (task.campaignId && !task.contactId && +cmd.due >= (await retryRules(tx,task)).ends) invalid();
    if (+callTime(cmd.due, await campaignWindow(tx, task)) !== +cmd.due) invalid();
    patch.status = 'scheduled';
    patch.dialId = null;
    patch.dueOn = cmd.due;
  } else if (cmd.kind === 'attempt') {
    if (task.ownerId !== actor.userId) throw new HdtError('forbidden');
    await canDial(tx, task, now, true, actor.staffRole);
    patch.result = cmd.outcome;
    if (cmd.outcome === 'refused') {
      await tx.insert(contactRefusals).values({ orgId: task.orgId, goal: task.goal }).onConflictDoNothing();
      patch.status = 'cancelled';
      patch.finishedOn = now;
    } else if (['failed', 'uncertain', 'wrong'].includes(cmd.outcome)) {
      patch.status = 'verify';
    } else {
      patch.attempts = task.attempts + 1;
      const policy = await retryRules(tx, task);
      patch.status = patch.attempts >= policy.attempts ? 'verify' : 'scheduled';
      if (patch.status === 'scheduled') {
        if (cmd.due && +cmd.due < +now + policy.delay) invalid();
        patch.dueOn = callTime(cmd.due ?? new Date(+now + policy.delay), await campaignWindow(tx, task));
        if (cmd.due && +cmd.due !== +patch.dueOn) invalid();
        if (+patch.dueOn >= policy.ends) {
          patch.status = 'verify';
          patch.dueOn = task.dueOn;
        }
      }
    }
  } else {
    if (task.status === 'verify' && !manager) throw new HdtError('forbidden');
    patch.status = 'cancelled';
    patch.finishedOn = now;
  }
  if (patch.dueOn || patch.ownerId) patch.remindedOn = null;
  const [updated] = await tx.update(contactTasks).set(patch).where(eq(contactTasks.taskId, cmd.id)).returning();
  if (patch.ownerId && patch.ownerId !== task.ownerId) await notifyOwner(tx, updated!);
  return { id: cmd.id, version: updated!.version };
}

/** Ключ запроса общий для всех операций в организации. Ответ повтора не зависит от последующих изменений. */
export async function executeContactTx(
  tx: Tx,
  actor: StaffActor,
  cmd: ContactCommand,
  now: Date,
  manager: boolean,
  resolve?: CallResolver,
  careTeam?: CareTeam,
  allowCampaigns = true,
): Promise<Result> {
  const { orgId, commandId } = cmd;
  // Порядок блокировок совпадает с ответом из карточки обращения.
  const ticketId =
    cmd.kind === 'start'
      ? cmd.ticketId
      : cmd.kind === 'reconcile'
        ? (
            await tx
              .select({ id: contacts.ticketId })
              .from(contacts)
              .where(and(eq(contacts.contactId, cmd.id), eq(contacts.orgId, orgId), eq(contacts.ownerId, actor.userId)))
          )[0]?.id
        : undefined;
  if (ticketId)
    await tx
      .select({ id: tickets.ticketId })
      .from(tickets)
      .where(and(eq(tickets.ticketId, ticketId), eq(tickets.orgId, orgId)))
      .for('update');
  if (cmd.kind === 'save') {
    // Отметки разных разговоров независимы. Передача и завершение берут исключительную блокировку организации.
    // Повтор ждёт записи команды. Одновременные правки одного разговора сериализует FOR UPDATE.
    await tx.execute(sql`with scope as materialized (select pg_advisory_xact_lock_shared(hashtextextended(${orgId},7759)))
      select pg_advisory_xact_lock(hashtextextended(${commandId},7761)) from scope`);
  } else await lockContacts(tx, orgId);
  const digest = createHash('sha256').update(JSON.stringify(cmd)).digest('hex');
  const fields = {
    actorId: contactEvents.actorId,
    digest: contactEvents.digest,
    objectId: contactEvents.objectId,
    version: contactEvents.version,
  };
  const matching = and(eq(contactEvents.orgId, orgId), eq(contactEvents.commandId, commandId));
  // П29. Для автосохранения получаем текущую версию и повтор одной выборкой после захвата ключа.
  // Если разговор больше не виден, проверяем повтор по журналу так же, как для остальных команд.
  const [save] = cmd.kind === 'save'
    ? await tx.select({ row: contacts, event: fields }).from(contacts)
        .leftJoin(contactEvents, matching)
        .where(and(eq(contacts.orgId, orgId), eq(contacts.contactId, cmd.id)))
        .for('update', { of: contacts })
    : [];
  const event = save ? save.event : (await tx.select(fields).from(contactEvents).where(matching))[0];
  if (event) {
    if (event.actorId !== actor.userId || event.digest !== digest) throw new HdtError('changed');
    return { id: event.objectId, version: event.version };
  }
  // Разрешаем повтор исполненной команды, сверку заказа и оформление уже начатого разговора.
  const planned =
    cmd.kind === 'start' && !cmd.dialId
      ? cmd.taskId
      : cmd.kind === 'claim' || cmd.kind === 'assign' || cmd.kind === 'attempt'
        ? cmd.id
        : undefined;
  if (!allowCampaigns && planned) {
    const task = await getTask(tx, orgId, planned);
    if (task.campaignId && !task.contactId) throw new HdtError('forbidden');
  }
  let result: Result;
  switch (cmd.kind) {
    case 'reconcile': {
      const [item] = await tx
        .select()
        .from(contacts)
        .where(and(eq(contacts.orgId, orgId), eq(contacts.contactId, cmd.id)))
        .for('update');
      if (!item || item.ownerId !== actor.userId) throw new HdtError('forbidden');
      if (item.callId || item.version !== cmd.version || item.channel !== 'phone') throw new HdtError('changed');
      const answers = stateSchema.parse(item.answers);
      const [task] = answers.taskId
        ? await tx
            .select({ personId: contactTasks.personId })
            .from(contactTasks)
            .where(and(eq(contactTasks.orgId, orgId), eq(contactTasks.taskId, answers.taskId)))
        : [];
      if (answers.taskId && !task) throw new HdtError('not_found');
      const call = await resolve?.(tx, cmd.callId, orgId, item.ticketId ?? undefined, task);
      if (!call || (item.endedOn && call.startedOn > item.endedOn) || (answers.direction && call.direction !== answers.direction))
        invalid();
      const { direction } = call;
      if (item.ticketId) await callbackDoneTx(tx, item.ticketId, call, call);
      await tx
        .update(contacts)
        .set({ callId: cmd.callId, startedOn: call.startedOn, version: item.version + 1, answers: { ...answers, direction } })
        .where(eq(contacts.contactId, cmd.id));
      result = { id: cmd.id, version: item.version + 1 };
      break;
    }
    case 'start':
      result = (await begin(tx, actor, cmd, now, resolve))!;
      break;
    case 'create': {
      if (cmd.due <= now || (!manager && cmd.ownerId && cmd.ownerId !== actor.userId)) invalid();
      await checkRefusal(tx, orgId, cmd.goal,cmd.personId);
      if (cmd.personId && !(await callMembersTx(tx, [orgId], [cmd.personId])).has(orgId + '/' + cmd.personId)) invalid();
      const task = await newTask(tx, orgId, cmd.goal, cmd.note, cmd.due, cmd.ownerId ?? null, {
        personId: cmd.personId,
        contactLanguage: cmd.contactLanguage,
        warningMinutes: cmd.warningMinutes,
      });
      result = { id: task.taskId, version: 1 };
      break;
    }
    case 'insert':
    case 'save':
    case 'ended':
    case 'finish':
    case 'transfer':
    case 'changeScript':
      result = await editContact(tx, actor, cmd, now, save?.row);
      if (cmd.kind === 'finish' && cmd.care) {
        if (!careTeam) throw new HdtError('forbidden');
        const [contact] = await tx
          .select()
          .from(contacts)
          .where(and(eq(contacts.contactId, cmd.id), eq(contacts.orgId, orgId)));
        if (!contact || contact.goal !== 'risk' || (cmd.outcome !== 'resolved' && cmd.outcome !== 'missed')) invalid();
        if (cmd.outcome === 'missed' && (contact.channel !== 'phone' || contact.callId)) invalid();
        if (cmd.outcome === 'resolved' && cmd.summary.length > 500) invalid();
        const { caseId, version, reason, nextOn } = cmd.care;
        const channel: 'phone' | 'chat' = contact.channel === 'phone' ? 'phone' : 'chat';
        const change = { commandId, caseId, version, nextOn, channel, ticketId: contact.ticketId ?? undefined };
        await lockCareTx(tx, orgId);
        await changeCareTx(
          tx,
          actor,
          orgId,
          cmd.outcome === 'missed' ? { ...change, kind: 'attempt' } : { ...change, kind: 'contact', reason, note: cmd.summary },
          careTeam,
          now,
        );
      }
      break;
    default:
      result = await editTask(tx, actor, cmd, now, manager);
  }
  const taskAction = ['create', 'claim', 'setPerson', 'assign', 'reschedule', 'cancel', 'attempt', 'fulfil'].includes(cmd.kind);
  const [linked] =
    taskAction || cmd.kind === 'finish' || cmd.kind === 'transfer'
      ? await tx
          .select({ id: contactTasks.taskId, due: contactTasks.dueOn })
          .from(contactTasks)
          .where(
            and(
              eq(contactTasks.orgId, orgId),
              taskAction
                ? eq(contactTasks.taskId, result.id)
                : or(
                    eq(contactTasks.contactId, result.id),
                    sql`${contactTasks.taskId}::text=(select answers->>'taskId' from hdt_contacts where contact_id=${result.id}::uuid)`,
                  ),
            ),
          )
          .limit(1)
      : [];
  const linkedGoal = cmd.kind === 'finish' && cmd.actions?.length
    ? (await tx.select({ goal: contacts.goal }).from(contacts).where(eq(contacts.contactId, result.id)))[0]!.goal : null;
  const actions = cmd.kind === 'finish' && cmd.actions?.length
    ? await insertTasks(tx, cmd.actions.map(a => ({
        orgId, contactId: result.id, actionOnly: !a.phone, goal: linkedGoal!, ownerId: a.ownerId, dueOn: a.due, note: a.note,
      }))) : [];
  const details = {
    actions: actions.map(a => ({ taskId: a.taskId, due: a.dueOn.toISOString() })),
    kind: cmd.kind,
    version: result.version,
    caseId: cmd.kind === 'finish' ? cmd.care?.caseId : undefined,
    promised: cmd.kind === 'finish' ? Boolean(cmd.promise) : undefined,
    callId: 'callId' in cmd ? cmd.callId : undefined,
    dialId: cmd.kind === 'start' ? cmd.dialId : undefined,
    personId: 'personId' in cmd ? cmd.personId : undefined,
    ownerId: 'ownerId' in cmd ? cmd.ownerId : undefined,
    due: linked?.due.toISOString() ?? ('due' in cmd ? cmd.due : undefined),
    outcome: 'outcome' in cmd ? cmd.outcome : undefined,
    taskId: linked?.id ?? ('taskId' in cmd ? cmd.taskId : undefined),
    skips: cmd.kind === 'save' ? cmd.skips : 'progress' in cmd ? cmd.progress?.skips : undefined,
    handoff: cmd.kind === 'transfer' ? cmd.note : undefined,
    agreementMessage: cmd.kind === 'save' ? cmd.agreementMessage : 'progress' in cmd ? cmd.progress?.agreementMessage : undefined,
    recording: cmd.kind === 'save' ? cmd.recording : 'progress' in cmd ? cmd.progress?.recording : undefined,
    identityMethod: cmd.kind === 'save' ? cmd.identityMethod : 'progress' in cmd ? cmd.progress?.identityMethod : undefined,
    checked: cmd.kind === 'save' ? cmd.checked : 'progress' in cmd ? cmd.progress?.checked : undefined,
    surveySkip: cmd.kind === 'save' ? cmd.surveySkip : 'progress' in cmd ? cmd.progress?.surveySkip : undefined,
    path: cmd.kind === 'save' ? cmd.path : 'progress' in cmd ? cmd.progress?.path : undefined,
  };
  await tx.insert(contactEvents).values({
    orgId,
    actorId: actor.userId,
    commandId,
    eventKind: cmd.kind,
    digest,
    objectId: result.id,
    version: result.version,
    details: { ...details, reason: 'reason' in cmd ? cmd.reason : undefined },
  });
  await writeAudit(tx, {
    action: 'org.contact_changed',
    objectType: 'organization',
    objectId: orgId,
    orgId,
    diff: { id: result.id, kind: cmd.kind, version: result.version },
  });
  return result;
}
