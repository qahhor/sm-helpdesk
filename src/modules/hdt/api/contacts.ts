import 'server-only';
import { searchRank } from '@/lib/search';
import { and, asc, desc, eq, getTableColumns, inArray, isNull, isNotNull, or, sql } from 'drizzle-orm';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import type { Tx } from '@/db/client';
import { readSettings, readSetting, type StaffContext } from '@/modules/hdc/api';
import { contactsEnabled } from '@/modules/hdr/api/contact-scripts';
export { contactsEnabled };
import { staffRoster, careOrgsTx } from '@/modules/hdu/api/automation';
import { commandSchema, contactResults, stateSchema, type Answers } from '../contacts';
import { executeContactTx, type CallResolver } from '../core/contacts';
import { HdtError } from '../error';
import { campaigns, contacts, contactTasks, contactRefusals, contactEvents, tickets, ticketMessages, careCases, contactReviews } from '../schema';
import { canSeePilot, pilotIdsFrom } from './metrics/pilot';
import { PILOT_ORGS_SETTING } from '../pref';
import { contactIds, contactOrgIds, contactRole } from '../core/contact-scope';
import { CARE_PILOT_SETTING, careVisibleFor, careTeamForContact } from './client-care';

export { checks, opening, closing, goals, outcomes, attempts, contactResults, nextStep } from '../contacts';
export { isHdtError } from '../error';
export type { Answers };

async function canWorkContacts(ctx: StaffContext) {
  if (ctx?.actor?.type !== 'staff' || !contactRole(ctx.actor.staffRole))
    return false;
  if (!(await contactsEnabled())) return false;
  return canSeePilot(ctx) || (await readSetting('cc1.operators')) === true;
}

export async function inContactScope(ctx: StaffContext, orgId: string) {
  return (await canWorkContacts(ctx)) && (await contactOrgIds()).includes(orgId);
}

export async function contactAccess(ctx: StaffContext, onlyCurrent = false) {
  if (ctx?.actor?.type !== 'staff' || !contactRole(ctx.actor.staffRole))
    throw new HdtError('forbidden');
  const team = canSeePilot(ctx);
  const [settings, roster] = await Promise.all([
    readSettings([
      'cc1.enabled',
      'cc1.operators',
      'cc1.org_ids',
      PILOT_ORGS_SETTING,
      CARE_PILOT_SETTING,
      'cc1.dial',
      'cc1.campaigns',
    ]),
    staffRoster(onlyCurrent ? ctx.actor.userId : undefined),
  ]);
  if (settings.get('cc1.enabled') !== true || (!team && settings.get('cc1.operators') !== true)) throw new HdtError('forbidden');
  const staff = roster.filter((p) => (team ? p.role === 'care' || p.role === 'admin' : p.userId === ctx.actor.userId));
  const current = staff.find((p) => p.userId === ctx.actor.userId && p.role === ctx.actor.staffRole);
  if (!current) throw new HdtError('forbidden');
  const names = (team ? roster : staff).map(({ userId, name }) => ({ userId, name }));
  return {
    staff,
    names,
    team,
    manager: team && (current.role === 'admin' || current.isLead),
    current,
    pilot: contactIds(settings),
    careIds: careVisibleFor(ctx, settings) ? pilotIdsFrom(settings.get(PILOT_ORGS_SETTING)) : [],
    allowDial: settings.get('cc1.dial') === true,
    allowCampaigns: settings.get('cc1.campaigns') !== false,
  };
}

/** Поиск участников открывается только команде в активной организации текущего пилота. */
export async function canChooseParticipant(ctx: StaffContext, orgId: unknown) {
  const access = await contactAccess(ctx, true);
  if (!access.team || typeof orgId !== 'string' || !access.pilot.includes(orgId)) return false;
  return withActor(ctx.actor, async tx => (await careOrgsTx(tx, [orgId])).length === 1);
}

export function visibleCampaign(ids: string[]) {
  return sql`not exists(select 1 from jsonb_array_elements(${campaigns.rules}->'rows') as entry
      where entry->>'orgId' is not null and not (${inArray(sql<string>`entry->>'orgId'`, ids)}))`;
}

export async function allowedOrgs(tx: Tx, ids: string[], orgId?: string) {
  const orgs = await careOrgsTx(tx, orgId ? ids.filter((id) => id === orgId) : ids);
  if (orgId && !orgs.length) throw new HdtError('not_found');
  return orgs;
}

export async function contactCommand(ctx: StaffContext, input: unknown, resolve?: CallResolver) {
  const parsed = commandSchema.safeParse(input);
  const access = await contactAccess(ctx, parsed.success && parsed.data.kind === 'save');
  if (!parsed.success) throw new HdtError('invalid_input');
  const data = parsed.data;
  if (
    !access.team &&
    (['assign', 'transfer', 'create', 'claim', 'setPerson'].includes(data.kind) ||
      (data.kind === 'start' && !data.ticketId && !data.callId && !data.taskId))
  )
    throw new HdtError('forbidden');
  if ('ownerId' in data && data.ownerId && !access.staff.some((p) => p.userId === data.ownerId && !p.awayUntil)) {
    throw new HdtError('invalid_input');
  }
  if (data.kind === 'finish' && data.actions?.some(action =>
    (!access.team && action.ownerId !== ctx.actor.userId) ||
    !access.staff.some(p => p.userId === action.ownerId && !p.awayUntil))) throw new HdtError('forbidden');
  const careTeam = data.kind === 'finish' && data.care ? await careTeamForContact(ctx, data.orgId) : undefined;
  return withActor(ctx.actor, async (tx) => {
    await allowedOrgs(tx, access.pilot, data.orgId);
    return executeContactTx(tx, ctx.actor, data, new Date(), access.manager, resolve, careTeam, access.allowCampaigns);
  }).catch((error) => {
    // У другой линии может быть невидимый для оператора открытый контакт.
    if (error?.cause?.code === '23505' || error?.code === '23505') throw new HdtError('already_taken');
    throw error;
  });
}

const filter = z.strictObject({
  search: z.string().trim().max(100).optional(),
  original: z.boolean().optional(),
  personId: z.uuid().optional(),
  orgId: z.uuid().optional(),
  id: z.uuid().optional(),
  mine: z.boolean().optional(),
  wrap: z.boolean().optional(),
  ticketId: z.uuid().optional(),
  callId: z.uuid().optional(),
  status: z.enum(['ready', 'scheduled', 'verify', 'done', 'cancelled', 'overdue']).optional(),
  campaignId: z.uuid().optional(),
  day: z.iso.date().optional(),
  category: z.enum(['A', 'B', 'C', 'D']).optional(),
  contactLanguage: z.enum(['ru', 'uz', 'en']).optional(),
  result: z.enum([...contactResults, 'accepted']).optional(),
  ownerId: z.uuid().optional(),
  taskId: z.uuid().optional(),
  channel: z.enum(['phone', 'chat']).optional(),
  goal: z.enum(['help', 'callback', 'risk', 'renew', 'complaint', 'check']).optional(),
  offset: z.number().int().min(0).max(1000000).default(0),
});

export async function contactBoard(ctx: StaffContext, input: unknown,
  verifiedCalls?: (tx:Tx, orgId:string, personId:string) => import('drizzle-orm').SQLWrapper) {
  const access = await contactAccess(ctx);
  const parsed = filter.safeParse(input);
  if (!parsed.success) throw new HdtError('invalid_input');
  const q = parsed.data;
  if (q.personId && !q.orgId) throw new HdtError('invalid_input');
  const { careIds, allowDial } = access;
  const showCare = careIds.length > 0;
  return withActor(ctx.actor, async (tx) => {
    // Для отдельного разговора не загружаем организации и задания всего пилота.
    const [target] =
      q.id && !q.orgId ? await tx.select({ id: contacts.orgId }).from(contacts).where(eq(contacts.contactId, q.id)).limit(1) : [];
    if (q.id && !q.orgId && !target) throw new HdtError('not_found');
    const visible = await allowedOrgs(tx, access.pilot, q.orgId ?? target?.id);
    let orgs = visible;
    if (!access.team && !q.orgId) {
      const owned = await tx
        .selectDistinct({ orgId: contacts.orgId })
        .from(contacts)
        .where(eq(contacts.ownerId, ctx.actor.userId));
      const assigned = await tx
        .selectDistinct({ orgId: contactTasks.orgId })
        .from(contactTasks)
        .where(eq(contactTasks.ownerId, ctx.actor.userId));
      const ids = new Set([...owned, ...assigned].map((o) => o.orgId));
      orgs = visible.filter((o) => ids.has(o.orgId));
    }
    // Только доступные организации, до LIMIT каждой ленты. Текст разговора не индексируем.
    const needle = q.search?.toLowerCase();
    const ticket = needle?.match(/^(?:sup-|#)?(\d{1,15})$/)?.[1];
    const matching = orgs.filter(o => (!q.category || o.category === q.category)
      && (!needle || ticket || searchRank(o.name, needle, q.original ? 'literal' : 'name') !== null));
    const ids = matching.map(o => o.orgId);
    const linked = ticket ? tx.select({ id: contacts.contactId }).from(contacts)
      .innerJoin(tickets, and(eq(contacts.ticketId, tickets.ticketId), eq(contacts.orgId, tickets.orgId)))
      .where(and(inArray(contacts.orgId, ids), eq(tickets.number, Number(ticket)))) : undefined;
    const tasksOnly = !!(q.result || q.contactLanguage || q.day || q.campaignId || q.taskId || q.status);
    const day = q.day ? new Date(q.day + 'T00:00:00+05:00') : undefined;
    const duringDay = (column: typeof tickets.firstResponseDueOn | typeof contactTasks.dueOn) => day
      ? sql`${column}>=${day.toISOString()}::timestamptz and ${column}<${new Date(+day + 86400000).toISOString()}::timestamptz`
      : undefined;
    const owner = q.mine ? ctx.actor.userId : q.ownerId;
    // Источником срока и уведомлений остаётся само обращение.
    const callbacks =
      !q.id &&
      !q.wrap &&
      !q.result && !q.contactLanguage && !q.campaignId && !q.taskId &&
      (!q.status || q.status === 'overdue') &&
      (!q.channel || q.channel === 'phone') &&
      (!q.goal || q.goal === 'callback')
        ? await tx
            .select({
              ticketId: tickets.ticketId,
              number: tickets.number,
              orgId: tickets.orgId,
              ownerId: tickets.assigneeId,
              dueOn: tickets.firstResponseDueOn,
              missedOn: tickets.callbackSlaOn,
            })
            .from(tickets)
            .where(
              and(
                inArray(tickets.orgId, ids),
                isNotNull(tickets.callbackSlaOn),
                ticket ? eq(tickets.number, Number(ticket)) : undefined,
                duringDay(tickets.firstResponseDueOn),
                q.status === 'overdue' ? sql`${tickets.firstResponseDueOn} < now()` : undefined,
                isNull(tickets.firstRespondedOn),
                isNull(tickets.mergedIntoId),
                isNull(tickets.closedOn),
                isNull(tickets.resolvedOn),
                q.personId ? eq(tickets.authorId, q.personId) : undefined,
                q.ticketId ? eq(tickets.ticketId, q.ticketId) : undefined,
                !access.team ? eq(tickets.assigneeId, ctx.actor.userId) : owner ? eq(tickets.assigneeId, owner) : undefined,
              ),
            )
            .orderBy(asc(tickets.firstResponseDueOn), asc(tickets.ticketId))
            .limit(51)
            .offset(q.offset)
        : [];
    // Не связываем людей по совпадению номера. Только явный участник или подтверждённый автор чата.
    const personal = q.personId ? sql`(
      (${contacts.channel}='chat' and ${tickets.authorId}=${q.personId}::uuid and ${contacts.answers}->'checked' ? 'identity')
      or (${contacts.channel}='phone' and ${verifiedCalls ? sql`${contacts.callId} in (${verifiedCalls(tx,q.orgId!,q.personId)})` : sql`false`})
      or (${contacts.callId} is null and exists(select 1 from hdt_contact_tasks pt where pt.org_id=${contacts.orgId}
        and pt.person_id=${q.personId}::uuid and pt.task_id::text=${contacts.answers}->>'taskId')))` : undefined;
    const taskMatch = and(
      q.personId ? sql`(${contactTasks.personId}=${q.personId}::uuid or (${contactTasks.personId} is null and
        ${contactTasks.contactId} in (${tx.select({id:contacts.contactId}).from(contacts)
          .leftJoin(tickets,eq(tickets.ticketId,contacts.ticketId)).where(and(eq(contacts.orgId,q.orgId!),personal))})))` : undefined,
      inArray(contactTasks.orgId, ids),
      duringDay(contactTasks.dueOn),
      linked ? or(inArray(contactTasks.contactId, linked), inArray(contactTasks.originId, linked)) : undefined,
      q.contactLanguage ? eq(contactTasks.contactLanguage, q.contactLanguage) : undefined,
      q.result ? eq(contactTasks.result, q.result) : undefined,
      q.taskId ? eq(contactTasks.taskId, q.taskId) : undefined,
      q.goal ? eq(contactTasks.goal, q.goal) : undefined,
      owner ? eq(contactTasks.ownerId, owner) : undefined,
      q.campaignId ? eq(contactTasks.campaignId, q.campaignId) : undefined,
      !q.status
        ? q.taskId || q.result
          ? undefined
          : isNull(contactTasks.finishedOn)
        : q.status === 'overdue'
          ? and(isNull(contactTasks.finishedOn), sql`${contactTasks.dueOn} < now()`)
          : eq(contactTasks.status, q.status),
    );
    const [recent] = q.orgId && !q.id && !q.callId && !q.ticketId ? await tx.select({
      total:sql<number>`count(*)::int`,
      complaints:sql<number>`count(*) filter(where ${contacts.goal}='complaint')::int`,
      unresolved:sql<number>`count(*) filter(where ${contacts.answers}->>'feedback'='unresolved')::int`,
      previous:sql<number>`count(*) filter(where ${contacts.startedOn}<now()-interval '45 days')::int`,
    }).from(contacts).leftJoin(tickets,and(eq(tickets.ticketId,contacts.ticketId),eq(tickets.orgId,contacts.orgId)))
      .where(and(inArray(contacts.orgId,ids),personal,eq(contacts.status,'closed'),
        sql`${contacts.startedOn}>=now()-interval '90 days'`)): [];
    const conversations = await tx
      .select({ contact: contacts, number: tickets.number, author: tickets.authorId, locale: tickets.locale, rated: sql<boolean>`${tickets.csatScore} is not null` })
      .from(contacts)
      .leftJoin(tickets, and(eq(tickets.ticketId, contacts.ticketId), eq(tickets.orgId, contacts.orgId)))
      .where(
        and(
          inArray(contacts.orgId, ids),
          personal,
          tasksOnly && !q.id
            ? inArray(
                sql`${contacts.answers}->>'taskId'`,
                tx
                  .select({ id: sql`${contactTasks.taskId}::text` })
                  .from(contactTasks)
                  .where(taskMatch),
              )
            : undefined,
          q.wrap ? and(eq(contacts.status, 'open'), sql`${contacts.answers}->>'wrapOn' is not null`) : undefined,
          q.id ? eq(contacts.contactId, q.id) : undefined,
          ticket ? eq(tickets.number, Number(ticket)) : undefined,
          q.channel ? eq(contacts.channel, q.channel) : undefined,
          q.goal ? eq(contacts.goal, q.goal) : undefined,
          q.callId ? eq(contacts.callId, q.callId) : undefined,
          q.ticketId ? eq(contacts.ticketId, q.ticketId) : undefined,
          owner ? eq(contacts.ownerId, owner) : undefined,
        ),
      )
      .orderBy(desc(contacts.startedOn), desc(contacts.contactId))
      .offset(q.offset)
      .limit(51);
    if (q.id && !conversations.length) throw new HdtError('not_found');
    // Сводка разговора не зависит от текущей страницы общей очереди и её фильтров.
    const selected = q.id ? conversations[0]?.contact.orgId : undefined;
    const current = conversations[0];
    const taskRows =
      q.id && !q.taskId && current?.contact.status === 'open'
        ? []
        : await tx
            .select({
              ...getTableColumns(contactTasks),
              conflict: sql<boolean>`exists(select 1 from hdt_contact_tasks other
                where other.owner_id=${contactTasks.ownerId} and other.finished_on is null
                and other.due_on=${contactTasks.dueOn} and other.task_id<>${contactTasks.taskId}
                and other.org_id=any(${sql.param(ids)}::uuid[]))`,
              campaignPaused: sql<boolean>`${contactTasks.campaignId} is not null and ${contactTasks.contactId} is null
                and (not ${access.allowCampaigns}::boolean or ${campaigns.status} is distinct from 'active')`,
            })
            .from(contactTasks)
            .leftJoin(campaigns, eq(campaigns.campaignId, contactTasks.campaignId))
            .where(and(taskMatch, q.id && !q.taskId ? or(eq(contactTasks.contactId, q.id),eq(contactTasks.originId,q.id)) : undefined))
            .orderBy(
              sql`case when ${contactTasks.contactId} is not null and ${contactTasks.dueOn}<now() then 0 when ${contactTasks.dueOn}<now() then 1 when ${contactTasks.contactId} is not null then 2 when ${contactTasks.goal}='callback' then 3 else 4 end`,
              asc(contactTasks.dueOn),
              desc(sql`coalesce((${campaigns.rules}->>'priority')::integer,0)`),
              asc(contactTasks.createdOn),
              asc(contactTasks.taskId),
            )
            .offset(q.offset)
            .limit(51);
    const sourceTaskId = selected && current ? stateSchema.parse(current.contact.answers).taskId : undefined;
    const [sourceTask] =
      sourceTaskId && selected
        ? await tx
            .select({ language: contactTasks.contactLanguage })
            .from(contactTasks)
            .where(and(eq(contactTasks.orgId, selected), eq(contactTasks.taskId, sourceTaskId)))
        : [];
    const messages = selected && current?.contact.channel === 'chat' && current.contact.ticketId &&
      current.contact.ownerId === ctx.actor.userId && current.contact.status === 'open'
      ? await tx.select({ id: ticketMessages.messageId, at: ticketMessages.createdOn }).from(ticketMessages)
        .where(and(eq(ticketMessages.orgId,selected),eq(ticketMessages.ticketId,current.contact.ticketId),
          eq(ticketMessages.authorId,ctx.actor.userId),eq(ticketMessages.authorType,'staff'),
          eq(ticketMessages.isInternal,false), eq(ticketMessages.isAuto,false),
          sql`${ticketMessages.createdOn}>=${current.contact.startedOn.toISOString()}::timestamptz`))
        .orderBy(desc(ticketMessages.createdOn)).limit(100) : [];
    const context =
      current && selected
        ? {
            category: orgs.find((o) => o.orgId === selected)?.category,
            language: current.contact.channel === 'chat' ? current.locale : sourceTask?.language,
            participant:
              current.contact.channel === 'chat' && stateSchema.parse(current.contact.answers).checked.includes('identity')
                ? current.author
                : null,
          }
        : null;
    const upcoming =
      selected && access.team
        ? await tx
            .select({
              taskId: contactTasks.taskId,
              contactId: contactTasks.contactId,
              goal: contactTasks.goal,
              ownerId: contactTasks.ownerId,
              dueOn: contactTasks.dueOn,
            })
            .from(contactTasks)
            .where(and(eq(contactTasks.orgId, selected), isNull(contactTasks.finishedOn)))
            .orderBy(
              sql`case when ${contactTasks.contactId} is not null and ${contactTasks.dueOn}<now() then 0 else 1 end`,
              asc(contactTasks.dueOn),
              asc(contactTasks.taskId),
            )
            .limit(3)
        : [];
    const cases = showCare
      ? await tx
          .select()
          .from(careCases)
          .where(
            and(
              inArray(
                careCases.orgId,
                (selected ? [selected] : ids).filter((id) => careIds.includes(id)),
              ),
              isNull(careCases.closedOn),
            ),
          )
          .orderBy(asc(careCases.contactDueOn))
      : [];
    const blockOrg = selected ?? q.orgId;
    const blocks =
      access.team && blockOrg
        ? await tx
            .select({ id: contactRefusals.refusalId, goal: contactRefusals.goal, scope:contactRefusals.scope,target:contactRefusals.target })
            .from(contactRefusals)
            .where(and(eq(contactRefusals.orgId, blockOrg), isNull(contactRefusals.releasedOn)))
        : [];
    const changes = q.taskId && taskRows.length ? await tx.select({
      at: contactEvents.createdOn, actor: contactEvents.actorId, details: contactEvents.details,
    }).from(contactEvents).where(and(inArray(contactEvents.orgId,ids),
      sql`(${contactEvents.details}->>'taskId'=${q.taskId} or ${contactEvents.details}->'actions' @> jsonb_build_array(jsonb_build_object('taskId',${q.taskId}::text)))`,
      inArray(contactEvents.eventKind,['create','assign','claim','reschedule','finish','attempt','fulfil','cancel'])))
      .orderBy(desc(contactEvents.createdOn)).limit(100) : [];
    const events = q.id
      ? await tx
          .select()
          .from(contactEvents)
          .where(and(eq(contactEvents.objectId, q.id), inArray(contactEvents.orgId, ids)))
          .orderBy(desc(contactEvents.createdOn), desc(contactEvents.eventId))
          .limit(100)
      : [];
    const reviews =
      q.id && current?.contact.status === 'closed'
        ? await tx
            .select()
            .from(contactReviews)
            .where(and(eq(contactReviews.contactId, q.id), inArray(contactReviews.orgId, ids)))
            .orderBy(desc(contactReviews.version))
        : [];
    return {
      matches: needle && !ticket ? matching.slice(0, 6).map(o => o.orgId) : [],
      orgs: orgs.map(({ orgId, name, category }) => ({ orgId, name, category })),
      staff: access.staff,
      names: access.names,
      team: access.team,
      current: access.current,
      manager: access.manager,
      allowCampaigns: access.allowCampaigns,
      cases,
      callbacks: callbacks.slice(0, 50),
      allowDial,
      blocks,
      context,
      upcoming,
      recent, messages, rated: !!selected && !!current?.rated,
      changes,
      events,
      reviews,
      tasks: taskRows.slice(0, 50),
      contacts: conversations
        .slice(0, 50)
        .map(({ contact, number }) => ({ ...contact, number, answers: stateSchema.parse(contact.answers) })),
      more: callbacks.length > 50 || (!q.wrap && taskRows.length > 50) || conversations.length > 50,
    };
  });
}

/** Сверка не раскрывает чужой разговор и не меняет его привязку. */
export async function reconciliationSource(ctx: StaffContext, input: unknown) {
  const parsed = z.uuid().safeParse(input);
  if (!parsed.success) return null;
  const access = await contactAccess(ctx, true);
  return withActor(ctx.actor, async (tx) => {
    const [item] = await tx.select().from(contacts).where(and(
      eq(contacts.contactId, parsed.data), eq(contacts.ownerId, ctx.actor.userId),
      eq(contacts.channel, 'phone'), isNull(contacts.callId),
    ));
    if (!item || !access.pilot.includes(item.orgId) || !(await allowedOrgs(tx, [item.orgId])).length) return null;
    const { direction, taskId } = stateSchema.parse(item.answers);
    const [task] = taskId ? await tx.select({ person: contactTasks.personId }).from(contactTasks)
      .where(and(eq(contactTasks.orgId, item.orgId), eq(contactTasks.taskId, taskId))) : [];
    if (taskId && !task) return null;
    return { orgId: item.orgId, ticket: item.ticketId, person: task?.person, direction, start: item.startedOn, end: item.endedOn };
  });
}

export function linkedCallIds(tx: Tx, orgId: string) {
  return tx.select({ id: contacts.callId }).from(contacts).where(and(eq(contacts.orgId, orgId), isNotNull(contacts.callId)));
}
