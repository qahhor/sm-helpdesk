import 'server-only';
import * as z from 'zod';
import { and, desc, eq, inArray, isNull, gte, lt, max, ne, notInArray, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { withActor, type SystemActor } from '@/db/with-actor';
import { noProtoKeys } from '@/lib/no-proto';
import { callMembersTx, callNumberKeysTx, staffRoster } from '@/modules/hdu/api/automation';
import { readContactsCsv, type ImportedContact } from '../contact-import';
import { contactOrgIds } from '../core/contact-scope';
import { compatibleCampaignScriptTx } from '@/modules/hdr/api/contact-scripts';
import { readSetting, writeAudit, type StaffContext } from '@/modules/hdc/api';
import { callTime, windowSchema } from '../contact-window';
import { localDayFormatter } from '../metrics-util';
import { listScripts } from '@/modules/hdr/api/contact-scripts';
import { assignBatch, eligibility, goal, invalid, note } from '../contacts';
import { numberBlocked, lockContacts, newTask, insertTasks, lockCampaignContacts } from '../core/contacts';
import { campaigns, careCases, careImports, careOutcomes, contactRefusals, contacts, contactTasks, ticketMessages, tickets } from '../schema';
import { HdtError } from '../error';
import { allowedOrgs, contactAccess, visibleCampaign } from './contacts';

const mode = z.enum(['manual', 'silent','renewal','control']);
const team = z
  .array(z.uuid())
  .max(100)
  .refine((ids) => new Set(ids).size === ids.length);
const limit = z.number().int().min(1).max(100);
const policy = {
  leadDays:z.int().min(1).max(90).default(7),
  starts: z.iso.datetime({ offset: true }).optional(),
  ends: z.iso.datetime({ offset: true }).optional(),
  priority: z.int().min(0).max(9).default(0),
  attempts: z.int().min(1).max(10).default(3),
  hours: z.int().min(24).max(720).default(24),
  success: z.enum(['resolved','verified']).default('resolved'),
  capacities: noProtoKeys(z.record(z.uuid(), limit)).default({}),
};
const inputSchema = z.strictObject({
  ...policy,
  mode,
  window: windowSchema.optional(),
  warningMinutes: z.int().min(0).max(10080).default(0),
  contactLanguage: z.enum(['ru', 'uz', 'en']).optional(),
  scriptId: z.uuid().optional(),
  distribution: z.enum(['capacity', 'equal', 'manual']).default('capacity'),
  team,
  limit,
  name: note,
  goal,
  csv: z.string().max(262144).optional(),
  daily: z.boolean().default(false),
  ids: z.array(z.string().trim().max(64)).max(500),
  due: z.iso.datetime({ offset: true }).transform((value) => new Date(value)),
});
const rulesSchema = z.strictObject({
  ...policy,
  mode,
  window: windowSchema.optional(),
  warningMinutes: z.int().min(0).max(10080).default(0),
  contactLanguage: z.enum(['ru', 'uz', 'en']).optional(),
  scriptId: z.uuid().optional(),
  distribution: z.enum(['capacity', 'equal', 'manual']).default('capacity'),
  team,
  limit,
  daily: z.boolean().default(false),
  scope: z.array(z.uuid()).optional(),
  ids: z.array(z.uuid()),
  rows: z.array(
    z.object({
      orgId: z.uuid().nullable(),
      reason: z.string(),
      line: z.number(),
      personId: z.uuid().optional(),
      due: z.iso.datetime().optional(),
      source: z.string().optional(),
    }),
  ),
});
const change = z.strictObject({
  id: z.uuid(),
  version: z.number().int().positive(),
  kind: z.enum(['launch', 'pause', 'resume', 'cancel', 'complete']),
});

type Incoming = (tx: Tx, ids: string[], now: Date) => Promise<Set<string>>;
type Row = z.infer<typeof rulesSchema>['rows'][number];
type Org = Awaited<ReturnType<typeof allowedOrgs>>[number];
async function selection(
  tx: Tx,
  orgs: Org[],
  ids: string[],
  purpose: string,
  silent: boolean,
  now: Date,
  incoming?: Incoming,
  imported?: ImportedContact[],
): Promise<Row[]> {
  const scope = orgs.map((org) => org.orgId);
  const calls = silent && incoming ? await incoming(tx, scope, now) : new Set<string>();
  const people = await callMembersTx(tx, scope, imported?.flatMap((i) => (i.personId ? [i.personId] : [])) ?? []);
  const history = await tx
    .select({ orgId: tickets.orgId, last: max(tickets.createdOn) })
    .from(tickets)
    .where(
      and(
        inArray(tickets.orgId, scope),
        ne(tickets.source, 'staff'),
        ne(tickets.source, 'test'),
        isNull(tickets.mergedIntoId),
        lt(tickets.createdOn, now),
      ),
    )
    .groupBy(tickets.orgId);
  const replies = await tx
    .select({ orgId: ticketMessages.orgId, last: max(ticketMessages.createdOn) })
    .from(ticketMessages)
    .innerJoin(tickets, eq(ticketMessages.ticketId, tickets.ticketId))
    .where(
      and(
        inArray(ticketMessages.orgId, scope),
        eq(ticketMessages.authorType, 'client'),
        eq(ticketMessages.isInternal, false),
        ne(tickets.source, 'test'),
        lt(ticketMessages.createdOn, now),
      ),
    )
    .groupBy(ticketMessages.orgId);
  const tasks = await tx
    .select({
      orgId: contactTasks.orgId,
      goal: contactTasks.goal,
      person: contactTasks.personId,
      action:contactTasks.actionOnly,
      finished: contactTasks.finishedOn,
    })
    .from(contactTasks)
    .where(
      and(
        inArray(contactTasks.orgId, scope),
        sql`(${contactTasks.finishedOn} is null or
        (${contactTasks.status}='done' and ${contactTasks.finishedOn} >= ${new Date(+now - 30 * 86400000).toISOString()}::timestamptz))`,
      ),
    );
  const risk = await tx
    .select({ orgId: careCases.orgId })
    .from(careCases)
    .where(and(inArray(careCases.orgId, scope), isNull(careCases.closedOn)));
  const seen = new Set<string>();
  const flags = await tx
    .select({ orgId: contactRefusals.orgId,scope:contactRefusals.scope,numberKey:contactRefusals.numberKey,target:contactRefusals.target,goal:contactRefusals.goal })
    .from(contactRefusals)
    .where(and(inArray(contactRefusals.orgId, scope), isNull(contactRefusals.releasedOn)));
  const byId = new Map(orgs.map((org) => [org.orgId, org]));
  const byCode = new Map<string, (typeof orgs)[number] | null>();
  for (const org of orgs) {
    const code = org.externalCompanyId;
    if (code) byCode.set(code, byCode.has(code) ? null : org);
  }
  const blockedOrgs = new Set(flags.filter(f=>f.scope==='all'||(f.scope==='goal'&&f.goal===purpose)).map(f=>f.orgId));
  const numbers = new Map<string, Set<string | null>>();
  for (const flag of flags) {
    if (flag.scope !== 'number') continue;
    const keys = numbers.get(flag.orgId) ?? new Set<string | null>();
    numbers.set(flag.orgId, keys.add(flag.numberKey));
  }
  const numberKeys = numbers.size ? await callNumberKeysTx(tx, [...numbers.keys()],
    imported?.flatMap(row => row.personId ? [row.personId] : []) ?? []) : undefined;
  const personal=flags.filter(f=>f.scope==='person');
  const restricted = new Set(personal.map(f=>f.orgId));
  const blockedPeople = new Set(personal.map(f=>f.orgId+'/'+f.target));
  const scheduledOrgs = new Set(risk.map((r) => r.orgId));
  const scheduledPeople = new Set<string>();
  const scheduledAny = new Set<string>();
  for(const task of tasks) {
    if(task.action || (task.finished && (!silent || task.goal!==purpose))) continue;
    if(silent || !task.person) scheduledOrgs.add(task.orgId);
    else if(task.goal===purpose) {
      scheduledPeople.add(task.orgId+'/'+task.person);
      scheduledAny.add(task.orgId);
    }
  }
  const openedOn = new Map(history.map((r) => [r.orgId, r.last]));
  const repliedOn = new Map(replies.map((r) => [r.orgId, r.last]));
  return ids.map((id, index) => {
    const org = byId.get(id) ?? (z.uuid().safeParse(id).success ? undefined : byCode.get(id));
    const item = imported?.[index];
    const line = item?.line ?? index + 1;
    if (item?.error) return { orgId: null, line, reason: item.error };
    if (item?.due && new Date(item.due) <= now) return { orgId: null, line, reason: 'deadline' };
    if (!org) return { orgId: null, line, reason: 'unknown' };
    const orgId = org.orgId;
    if (item?.personId && !people.has(orgId + '/' + item.personId)) return { orgId, line, reason: 'person' };
    const recipient = orgId + '/' + (item?.personId ?? '');
    if (seen.has(recipient)) return { orgId, line, reason: 'duplicate' };
    seen.add(recipient);
    const blocked = blockedOrgs.has(orgId) || numberBlocked(numbers.get(orgId), numberKeys?.get(recipient)) || (item?.personId ? blockedPeople.has(recipient):restricted.has(orgId));
    const scheduled = scheduledOrgs.has(orgId) || (item?.personId ? scheduledPeople.has(recipient) : scheduledAny.has(orgId));
    const opened = openedOn.get(orgId);
    const reply = repliedOn.get(orgId);
    const last = reply && (!opened || reply > opened) ? reply : (opened ?? null);
    const reason =
      silent && calls.has(orgId) && !blocked && !scheduled
        ? 'recent'
        : silent
          ? eligibility({ ...org, last, blocked, scheduled }, now)
          : blocked
            ? 'blocked'
            : scheduled
              ? 'scheduled'
              : 'ready';
    return { orgId, line, reason, ...(item && reason === 'ready' ? { personId: item.personId, due: item.due } : {}) };
  });
}

async function sources(tx:Tx,mode:string,ids:string[],days:number,now:Date) {
  const result=new Map<string,string>();
  if(mode==='renewal'){
    const day=(n:number)=>new Date(+now+18000000+n*86400000).toISOString().slice(0,10);
    const rows=await tx.select({org:careOutcomes.orgId,id:careOutcomes.outcomeId,due:careOutcomes.dueOn})
      .from(careOutcomes).innerJoin(careImports,eq(careImports.importId,careOutcomes.importId))
      .where(and(inArray(careOutcomes.orgId,ids),eq(careOutcomes.renewal,'pending'),
        gte(careOutcomes.dueOn,day(0)),lt(careOutcomes.dueOn,day(days+1)),
        gte(careImports.asOf,day(-30)),lt(careImports.asOf,day(1)),
        sql`not exists(select 1 from hdt_care_imports newer where newer.period=${careImports.period} and newer.revision>${careImports.revision})`))
      .orderBy(desc(careOutcomes.dueOn),desc(careOutcomes.outcomeId));
    for(const row of rows) result.set(row.org,row.id);
  } else if(mode==='control'){
    const rows=await tx.selectDistinctOn([contacts.orgId],{org:contacts.orgId,id:contacts.contactId})
      .from(contacts).where(and(inArray(contacts.orgId,ids),eq(contacts.status,'closed'),eq(contacts.outcome,'resolved'),
        ne(contacts.goal,'check'),gte(contacts.endedOn,new Date(+now-days*86400000)),
        sql`not exists(select 1 from hdt_contacts next_call where next_call.org_id=${contacts.orgId}
          and next_call.started_on>=${contacts.endedOn} and next_call.goal='check')`))
      .orderBy(contacts.orgId,desc(contacts.endedOn),desc(contacts.contactId));
    for(const row of rows) result.set(row.org,row.id);
  }
  return result;
}

export async function validatePlan(ctx: StaffContext, input: unknown) {
  const access = await contactAccess(ctx);
  if (!access.manager) throw new HdtError('forbidden');
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) invalid();
  const data = parsed.data;
  if ((await readSetting('cc1.campaigns')) === false) throw new HdtError('forbidden');
  if (Object.keys(data.capacities).some(id => !data.team.includes(id)) ||
      (data.starts && new Date(data.starts) >= data.due) ||
      (data.ends && new Date(data.ends) < data.due)) invalid();
  if (data.daily && data.mode !== 'silent') invalid();
  if ((data.mode==='control' && data.goal!=='check') || (data.mode==='renewal' && data.goal!=='renew')) invalid();
  if (data.csv && (data.ids.length || data.mode !== 'manual')) invalid();
  if (
    data.scriptId &&
    !(await listScripts(ctx, data.goal)).some(
      (s) => s.status === 'published' && s.scriptId === data.scriptId && s.scope.channel !== 'chat' && s.scope.direction !== 'in',
    )
  )
    invalid();
  const now = new Date();
  if (data.due <= now || data.team.some((id) => !access.staff.some((p) => p.userId === id && !p.awayUntil))) invalid();
  return { access, data };
}

export async function previewCampaign(ctx: StaffContext, input: unknown, incoming?: Incoming) {
  const { access, data } = await validatePlan(ctx, input);
  const imported = data.csv ? readContactsCsv(data.csv, data.goal, new Date()) : undefined;
  return withActor(ctx.actor, (tx) => saveCampaignDraftTx(tx, access, data, imported, incoming));
}

function validDeadline(value: string, rules: {starts?:string;ends?:string;window?:z.infer<typeof windowSchema>}) {
  const at = new Date(value);
  return (!rules.starts || at >= new Date(rules.starts)) && (!rules.ends || at < new Date(rules.ends))
    && +callTime(at,rules.window) === +at;
}

export async function saveCampaignDraftTx(
  tx: Tx,
  access: Awaited<ReturnType<typeof contactAccess>>,
  data: z.output<typeof inputSchema>,
  imported?: ImportedContact[],
  incoming?: Incoming,
) {
  const now = new Date();
  const orgs = await allowedOrgs(tx, access.pilot);
  const ids = imported?.map((i) => i.code) ?? (data.mode !== 'manual' ? orgs.map((o) => o.orgId) : data.ids);
  if (!ids.length) invalid();
  const validated = imported?.map(r => r.due && !validDeadline(r.due,data) ? {...r,error:'deadline'} : r);
  const rows = await selection(tx, orgs, ids, data.goal, data.mode === 'silent', now, incoming, validated);
  if (data.mode==='renewal'||data.mode==='control') {
    const eligible=await sources(tx,data.mode,ids,data.leadDays,now);
    for(const r of rows) if(r.orgId && r.reason==='ready'){
      r.source=eligible.get(r.orgId);
      if(!r.source) r.reason='noSource';
    }
  }
  const rules = {
    leadDays:data.leadDays, starts: data.starts, ends: data.ends, priority: data.priority, attempts: data.attempts,
    success: data.success, hours: data.hours, capacities: data.capacities,
    mode: data.mode,
    daily: data.daily,
    scope: data.daily ? ids : undefined,
    window: data.window,
    warningMinutes: data.warningMinutes,
    contactLanguage: data.contactLanguage,
    scriptId: data.scriptId,
    distribution: data.distribution,
    team: data.team,
    limit: data.limit,
    rows,
    ids: rows.flatMap((r) => (r.reason === 'ready' && r.orgId ? [r.orgId] : [])),
  };
  const [draft] = await tx
    .insert(campaigns)
    .values({ name: data.name, goal: data.goal, version: 1, dueOn: data.due, status: 'draft', rules })
    .returning();
  const id = draft!.campaignId;
  await writeAudit(tx, { action: 'org.campaign_changed', objectType: 'organization', objectId: id, diff: { kind: 'draft' } });
  return { id, rows };
}

async function launch(
  tx: Tx,
  row: typeof campaigns.$inferSelect,
  access: Awaited<ReturnType<typeof contactAccess>>,
  now: Date,
  incoming?: Incoming,
) {
  const rules = rulesSchema.parse(row.rules);
  const orgs = await allowedOrgs(tx, access.pilot);
  if (rules.ends && +new Date(rules.ends) <= +now) invalid();
  const ids = rules.ids;
  if ((!ids.length && !rules.daily) || row.dueOn <= now) invalid();
  const accepted = rules.rows.filter((r) => r.reason === 'ready');
  if(rules.mode==='renewal'||rules.mode==='control'){
    const current=await sources(tx,rules.mode,ids,rules.leadDays,now);
    if(accepted.some(r=>!r.source || current.get(r.orgId!)!==r.source)) throw new HdtError('changed');
  }
  const membersOf = await callMembersTx(
    tx,
    ids,
    accepted.flatMap((r) => (r.personId ? [r.personId] : [])),
  );
  const contexts: Array<{ line: string; category: string | null; due: Date }> = [];
  const roles = new Set(access.staff.filter((p) => !rules.team.length || rules.team.includes(p.userId)).map((p) => p.role));
  const categories = new Map(orgs.map((o) => [o.orgId, o.category]));
  // Первое окно может быть пустым. Все будущие задания относятся к категории A.
  if (rules.daily && rules.scriptId) {
    for (const line of roles) contexts.push({ line, category: 'A', due: row.dueOn });
  }
  for (const r of accepted) {
    if ((r.due && (new Date(r.due) <= now || !validDeadline(r.due,rules))) || (r.personId && !membersOf.has(r.orgId + '/' + r.personId)))
      throw new HdtError('changed');
    if (rules.scriptId)
      for (const line of roles)
        contexts.push({ line, category: categories.get(r.orgId!) ?? null, due: r.due ? new Date(r.due) : row.dueOn });
  }
  if (rules.scriptId && !(await compatibleCampaignScriptTx(tx, rules.scriptId, row.goal, contexts))) invalid();
  const fresh = await selection(tx, orgs, ids, row.goal, rules.mode === 'silent', now, incoming,
    accepted.map(r=>({...r,code:r.orgId!})));
  if (fresh.some((r) => r.reason !== 'ready')) throw new HdtError('changed');
  // Запуски на разных организациях могут затрагивать одних сотрудников. Порядок общий с захватом задания.
  if (rules.distribution !== 'manual') await lockCapacity(tx, rules.team);
  const load = await tx
    .select({ id: contactTasks.ownerId, count: sql<number>`count(*)::int` })
    .from(contactTasks)
    .where(and(isNull(contactTasks.finishedOn), inArray(contactTasks.ownerId, rules.team)))
    .groupBy(contactTasks.ownerId);
  const recent = await tx
    .select({ owner: contactTasks.ownerId, at: sql<string>`max(${contactTasks.assignedOn})::text` })
    .from(contactTasks)
    .where(inArray(contactTasks.ownerId, rules.team))
    .groupBy(contactTasks.ownerId);
  const last = new Map(recent.map((r) => [r.owner, r.at ?? '']));
  const members = [...rules.team]
    .sort((a, b) => (last.get(a) ?? '').localeCompare(last.get(b) ?? ''))
    .map((id) => {
      if (!access.staff.some((p) => p.userId === id && !p.awayUntil)) throw new HdtError('changed');
      return { id, limit: rules.capacities[id] ?? rules.limit, load: load.find((r) => r.id === id)?.count ?? 0 };
    });
  const owners = rules.distribution === 'manual' ? [] : assignBatch(ids.length, members, rules.distribution);
  if (ids.some((id,i)=>accepted[i]?.orgId!==id)) invalid();
  for (let at = 0; at < ids.length; at += 500) {
    await insertTasks(
      tx,
      ids.slice(at, at + 500).map((orgId, i) => {
        const match = accepted[at+i];
        return {
          orgId,
          goal: row.goal,
          note: row.name,
          dueOn: match?.due ? new Date(match.due) : row.dueOn,
          ownerId: owners[at + i] ?? null,
          campaignId: row.campaignId,
          personId: match?.personId,
          contactLanguage: rules.contactLanguage,
          warningMinutes: rules.warningMinutes,
        };
      }),
    );
  }
}

async function lockCapacity(tx: Tx, staff: string[]) {
  if (!staff.length) return;
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(id,7760)) from (select unnest(${sql.param(staff)}::text[]) as id order by id) ordered`,
  );
}

export async function changeCampaign(ctx: StaffContext, input: unknown, incoming?: Incoming) {
  const access = await contactAccess(ctx);
  if (!access.manager) throw new HdtError('forbidden');
  const parsed = change.safeParse(input);
  if (!parsed.success) invalid();
  const { id, version, kind } = parsed.data;
  if (['launch', 'resume'].includes(kind) && (await readSetting('cc1.campaigns')) === false) throw new HdtError('forbidden');
  return withActor(ctx.actor, async (tx) => {
    // Команды сотрудника сначала блокируют организацию, затем кампанию.
    const [draft] = await tx.select({ rules: campaigns.rules }).from(campaigns).where(eq(campaigns.campaignId, id));
    if (!draft) throw new HdtError('not_found');
    const affected = rulesSchema.parse(draft.rules);
    const visible = new Set(access.pilot);
    const scope = [...new Set(affected.scope ?? affected.ids)].sort();
    if (scope.some((orgId) => !visible.has(orgId))) throw new HdtError('forbidden');
    await lockCampaignContacts(tx, scope);
    const [row] = await tx.select().from(campaigns).where(eq(campaigns.campaignId, id)).for('update');
    if (!row) throw new HdtError('not_found');
    if (row.version !== version) throw new HdtError('changed');
    const next = { launch: 'active', pause: 'paused', resume: 'active', cancel: 'cancelled', complete: 'completed' }[kind];
    const from = {
      launch: ['draft'],
      pause: ['active'],
      resume: ['paused'],
      cancel: ['draft', 'paused', 'active'],
      complete: ['active', 'paused'],
    }[kind];
    if (!from.includes(row.status)) invalid();
    if (rulesSchema.parse(row.rules).rows.some((r) => r.orgId && !visible.has(r.orgId))) throw new HdtError('forbidden');
    const now = new Date();
    if (kind === 'launch') await launch(tx, row, access, now, incoming);
    if (kind === 'cancel' || kind === 'complete') {
      const open = and(eq(contactTasks.campaignId, id), isNull(contactTasks.finishedOn));
      const active = await tx.select({ taskId: contactTasks.taskId }).from(contactTasks).where(open).limit(1);
      if (kind === 'complete' && active.length) invalid();
      if (kind === 'cancel' && active.length) {
        // Обещания и уже начатые разговоры остаются у исполнителей.
        const keep = await tx
          .select({ id: sql<string>`${contacts.answers}->>'taskId'` })
          .from(contacts)
          .where(and(eq(contacts.status, 'open'), inArray(contacts.orgId, access.pilot)));
        const protectedIds = keep.flatMap((c) => (c.id ? [c.id] : []));
        await tx
          .update(contactTasks)
          .set({ version: sql`${contactTasks.version}+1`, status: 'cancelled', finishedOn: now })
          .where(
            and(
              open,
              isNull(contactTasks.contactId),
              isNull(contactTasks.dialId),
              protectedIds.length ? notInArray(contactTasks.taskId, protectedIds) : undefined,
            ),
          );
      }
    }
    await tx
      .update(campaigns)
      .set({ status: next, version: version + 1 })
      .where(eq(campaigns.campaignId, id));
    await writeAudit(tx, {
      action: 'org.campaign_changed',
      objectType: 'organization',
      objectId: id,
      diff: { kind, version: version + 1 },
    });
    return id;
  });
}

const campaignSearch = z.strictObject({
  find: z.string().trim().max(100).optional(),
  state: z.enum(['draft','active','paused','completed','cancelled']).optional(),
  source: mode.optional(),
  purpose: goal.optional(),
  member: z.uuid().optional(),
  offset: z.int().min(0).max(1000000).default(0),
});

async function progressTx(tx:Tx, ids:string[], orgs:string[]) {
  if (!ids.length) return new Map<string,{total:number; open:number; cancelled:number; late:number; waiting:number}>();
  const rows = await tx.select({
    id: contactTasks.campaignId,
    total: sql<number>`count(*)::int`,
    open: sql<number>`count(*) filter(where ${contactTasks.finishedOn} is null)::int`,
    cancelled: sql<number>`count(*) filter(where ${contactTasks.status}='cancelled')::int`,
    late: sql<number>`count(*) filter(where ${contactTasks.finishedOn} is null and ${contactTasks.dueOn}<now())::int`,
    waiting: sql<number>`count(*) filter(where ${contactTasks.finishedOn} is null and ${contactTasks.ownerId} is null)::int`,
  }).from(contactTasks)
    .where(and(inArray(contactTasks.campaignId,ids),inArray(contactTasks.orgId,orgs)))
    .groupBy(contactTasks.campaignId);
  return new Map(rows.map(row => [row.id, row]));
}

// Для реестра не выгружаем содержимое CSV и не строим прогноз для каждого черновика.
export async function campaignDirectory(ctx: StaffContext, input: unknown) {
  const access = await contactAccess(ctx);
  if (!access.manager) throw new HdtError('forbidden');
  const parsed = campaignSearch.safeParse(input);
  if (!parsed.success) invalid();
  const q = parsed.data;
  return withActor(ctx.actor, async tx => {
    const ids = (await allowedOrgs(tx, access.pilot)).map(org => org.orgId);
    const source = sql<string>`${campaigns.rules}->>'mode'`;
    // Та же проверка всех строк, что в карточке. До подсчёта и разбивки на страницы.
    const visible = visibleCampaign(ids);
    const where = and(visible,
      q.find ? sql`strpos(lower(${campaigns.name}),lower(${q.find})) > 0` : undefined,
      q.source ? eq(source,q.source) : undefined,
      q.purpose ? eq(campaigns.goal,q.purpose) : undefined,
      q.member ? sql`jsonb_exists(${campaigns.rules}->'team',${q.member})` : undefined,
    );
    const counts = await tx.select({status:campaigns.status,count:sql<number>`count(*)::int`})
      .from(campaigns).where(where).groupBy(campaigns.status);
    const rows = await tx.select({
      id:campaigns.campaignId, name:campaigns.name, goal:campaigns.goal, status:campaigns.status,
      due:campaigns.dueOn, source,
      included:sql<number>`jsonb_array_length(${campaigns.rules}->'ids')`,
      volume:sql<number>`jsonb_array_length(${campaigns.rules}->'rows')`,
      team:sql<string[]>`${campaigns.rules}->'team'`,
      daily:sql<boolean>`coalesce((${campaigns.rules}->>'daily')::boolean,false)`,
    }).from(campaigns).where(and(where,q.state ? eq(campaigns.status,q.state) : undefined))
      .orderBy(desc(campaigns.createdOn),desc(campaigns.campaignId)).limit(50).offset(q.offset);
    const progress = await progressTx(tx,rows.map(row => row.id),ids);
    return {
      counts: new Map(counts.map(item => [item.status,item.count])),
      rows: rows.map(row => ({...row, progress:progress.get(row.id)})),
    };
  });
}

export async function listCampaigns(ctx: StaffContext, offset = 0, focus?: string) {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1000000 || (focus && !z.uuid().safeParse(focus).success)) invalid();
  const access = await contactAccess(ctx);
  if (!access.manager) throw new HdtError('forbidden');
  return withActor(ctx.actor, async (tx) => {
    const ids = new Set((await allowedOrgs(tx, access.pilot)).map((org) => org.orgId));
    const rows = await tx.select().from(campaigns).where(focus ? eq(campaigns.campaignId,focus) : undefined)
      .orderBy(desc(campaigns.createdOn),desc(campaigns.campaignId)).limit(100).offset(offset);
    const progress = await progressTx(tx,rows.map(row => row.campaignId),[...ids]);
    const work = await tx.select({ id: contactTasks.ownerId,
      count: sql<number>`count(*) filter(where ${contactTasks.finishedOn} is null)::int`,
      last: sql<string>`max(${contactTasks.assignedOn})::text` }).from(contactTasks)
      .where(inArray(contactTasks.ownerId,access.staff.map(member => member.userId))).groupBy(contactTasks.ownerId);
    return rows.flatMap((row) => {
      const rules = rulesSchema.parse(row.rules);
      if (!rules.rows.every((r) => !r.orgId || ids.has(r.orgId))) return [];
      const pool = rules.team.map(id => {
        const load = work.find(m => m.id === id);
        return { id, load: load?.count ?? 0, last: load?.last ?? '', limit: rules.capacities[id] ?? rules.limit };
      }).sort((a,b) => a.last.localeCompare(b.last));
      const projected = row.status === 'draft' && rules.distribution !== 'manual'
        ? assignBatch(rules.ids.length, pool, rules.distribution) : [];
      const forecast = pool.map(p => ({ ...p, added: projected.filter(id => id === p.id).length }));
      const days = new Map<string, number>();
      const date = localDayFormatter(rules.window?.zone ?? 'Asia/Tashkent');
      const defaultDay = date.format(row.dueOn);
      rules.rows.filter((r) => r.reason === 'ready').forEach((r, i) => {
        const day = r.due ? date.format(new Date(r.due)) : defaultDay;
        const key = day + '/' + (projected[i] ?? '');
        days.set(key, (days.get(key) ?? 0) + 1);
      });
      const daily=[...days].sort().map(([key,count])=>({day:key.slice(0,10),owner:key.slice(11),count}));
      return [{ ...row, rules, forecast, daily, progress:progress.get(row.campaignId) }];
    });
  });
}

/** Повторный отбор не расширяет подтверждённый список. Уникальность пары кампания и организация защищает от повторов. */
export async function runDailyCampaigns(actor: SystemActor, now: Date, incoming: Incoming) {
  if (actor.type !== 'system' || actor.job !== 'care.evaluate') throw new HdtError('forbidden');
  if ((await readSetting('cc1.enabled')) !== true || (await readSetting('cc1.campaigns')) === false) return;
  const ids = await contactOrgIds();
  const people = await staffRoster();
  const schedule = async (tx: Tx) => {
    await tx.execute(sql`select set_config('app.cc1_schedule','1',true)`);
  };
  const active = await withActor(actor, async (tx) => {
    await schedule(tx);
    return tx
      .select()
      .from(campaigns)
      .where(and(eq(campaigns.status, 'active'), sql`${campaigns.dueOn}>${now.toISOString()}::timestamptz`));
  });
  for (const row of active) {
    const rules = rulesSchema.parse(row.rules);
    if ((rules.starts && +new Date(rules.starts) > +now) || (rules.ends && +new Date(rules.ends) <= +now)) continue;
    if (!rules.daily || rules.mode !== 'silent' || !rules.scope) continue;
    const staff = rules.team.filter((id) =>
      people.some((p) => p.userId === id && !p.awayUntil && ['care', 'admin'].includes(p.role)),
    );
    const added = new Map<string, number>();
    for (const orgId of rules.scope.filter((id) => ids.includes(id)).sort()) {
      await withActor(actor, async (tx) => {
        await schedule(tx);
        await tx.execute(sql`select set_config('app.cc1_org',${orgId},true)`);
        await lockContacts(tx, orgId);
        const [live] = await tx
          .select({ id: campaigns.campaignId })
          .from(campaigns)
          .where(
            and(eq(campaigns.campaignId, row.campaignId), eq(campaigns.version, row.version), eq(campaigns.status, 'active')),
          );
        if (!live) return;
        const [prior] = await tx
          .select({ id: contactTasks.taskId })
          .from(contactTasks)
          .where(and(eq(contactTasks.campaignId, row.campaignId), eq(contactTasks.orgId, orgId)));
        if (prior) return;
        const orgs = await allowedOrgs(tx, [orgId]);
        if (!orgs.length) return;
        const [check] = await selection(tx, orgs, [orgId], row.goal, true, now, incoming);
        if (check?.reason !== 'ready') return;
        // За время обхода списка другая кампания могла исчерпать лимит того же сотрудника.
        let owner: string | null = null;
        if (staff.length && rules.distribution !== 'manual') {
          await lockCapacity(tx, staff);
          await tx.execute(sql`select set_config('app.cc1_due','1',true)`);
          const counts = await tx
            .select({
              owner: contactTasks.ownerId,
              last: sql<string>`max(${contactTasks.assignedOn})::text`,
              n: sql<number>`count(*)::int`,
            })
            .from(contactTasks)
            .where(and(isNull(contactTasks.finishedOn), inArray(contactTasks.ownerId, staff)))
            .groupBy(contactTasks.ownerId);
          await tx.execute(sql`select set_config('app.cc1_due','0',true)`);
          const lookup = new Map(counts.map((c) => [c.owner, c]));
          const team = staff
            .map((id) => ({
              id,
              load: lookup.get(id)?.n ?? 0,
              last: lookup.get(id)?.last ?? '',
              limit: rules.capacities[id] ?? rules.limit,
              added: added.get(id) ?? 0,
            }))
            .sort((a, b) => a.last.localeCompare(b.last));
          owner = assignBatch(1, team, rules.distribution)[0] ?? null;
        }
        const task = await newTask(tx, orgId, row.goal, row.name, row.dueOn, owner, {
          campaignId: row.campaignId,
          contactLanguage: rules.contactLanguage,
          warningMinutes: rules.warningMinutes,
        });
        if (owner) {
          added.set(owner, (added.get(owner) ?? 0) + 1);
          staff.push(...staff.splice(staff.indexOf(owner), 1));
        }
        await writeAudit(tx, {
          action: 'org.contact_changed',
          objectType: 'organization',
          objectId: orgId,
          orgId,
          diff: { kind: 'daily', taskId: task.taskId, campaignId: row.campaignId },
        });
      });
    }
  }
}
