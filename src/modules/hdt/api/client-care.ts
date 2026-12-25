import 'server-only';
import { searchRank } from '@/lib/search';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import * as z from 'zod';
import { withActor, type SystemActor } from '@/db/with-actor';
import { FRESH_SIGN_IN_SEC, isFresh, readSetting, writeSettingTx } from '@/modules/hdc/api';
import type { StaffContext } from '@/modules/hdu/api';
import { careOrgsTx, staffRoster } from '@/modules/hdu/api/automation';
import { careOpenInput, careChangeInput, careRisk, careTiming, CARE_STATUSES } from '../client-care';
import { CLIENT_FLAGS, CLIENT_HEALTH_DAYS, CLIENT_SPIKE_DAYS } from '../client-health';
import { changeCareTx, dueCareTx, evaluateTx, lockCareTx, openCareTx } from '../core/client-care';
import { HdtError } from '../error';
import { parseInput } from '../input';
import { REPORT_REVIEW_ROLES } from '../pref';
import { careCases, careEvents, careSignals, npsResponses, tickets, ticketEvents } from '../schema';
import { inPeriod } from '../core/metrics';
import { firstResponseBreach, resolutionBreach } from '../core/sla';
import { careHealthTx, competitorWords, orgHealth } from './client-health';
import { careDataAlertTx, careJobsTx } from '../core/care-control';
import { calendarTx, observeTx, preventionConfig } from '../core/care-observation';
import { activityKinds } from '../care-prevention';
import { pilotOrgIds } from './metrics/pilot';

export { CARE_STATUSES, CARE_CHANNELS, CARE_EXCEPTIONS, CARE_MANUAL, CARE_REASONS } from '../client-care';
export { CLIENT_FLAGS } from '../client-health';
export { activityKinds, riskAdvice } from '../care-prevention';
export { isHdtError } from '../error';

const SETTING = 'care.pilot';
export const CARE_PILOT_SETTING = SETTING;
const configInput = z.strictObject({ enabled: z.boolean(), ownerId: z.uuid().nullable() });
const roles: readonly string[] = REPORT_REVIEW_ROLES;
export function canUseCare(ctx: StaffContext) {
  return ctx?.actor?.type === 'staff' && roles.includes(ctx.actor.staffRole);
}

async function config() {
  return parseConfig(await readSetting(SETTING));
}

/** Настройка раздела удержания по сохранённому значению: непонятное значение это выключено. */
export function parseConfig(value: unknown) {
  const setting = configInput.safeParse(value);
  return setting.success ? setting.data : { enabled: false, ownerId: null };
}

export function careVisibleFor(ctx: StaffContext, settings: Map<string, unknown>) {
  return canUseCare(ctx) && (ctx.actor.staffRole === 'admin' || parseConfig(settings.get(SETTING)).enabled);
}

export async function canSeeCare(ctx: StaffContext) {
  return canUseCare(ctx) && (ctx.actor.staffRole === 'admin' || (await config()).enabled);
}

async function team(ownerId: string | null) {
  const roster = await staffRoster();
  const staff = roster
    .filter((r) => r.role === 'care' || r.role === 'admin')
    .map(({ userId, name, role }) => ({ userId, name, role }));
  const owners = staff.filter((r) => r.role === 'care').map((r) => r.userId);
  const admins = staff.filter((r) => r.role === 'admin').map((r) => r.userId);
  const leads = roster.filter((r) => r.role === 'care' && r.isLead).map((r) => r.userId);
  const duty =
    ownerId && roster.some((r) => r.userId === ownerId && r.role === 'care' && !r.awayUntil) ? ownerId : null;
  return { staff, owners, admins, supervisors: [...admins, ...leads], duty };
}

export async function configureCare(ctx: StaffContext, input: unknown) {
  if (!canUseCare(ctx) || ctx.actor.staffRole !== 'admin') throw new HdtError('forbidden');
  if (!isFresh(ctx, new Date(), FRESH_SIGN_IN_SEC)) throw new HdtError('stale_session');
  const data = parseInput(configInput, input);
  if (data.ownerId && !(await team(data.ownerId)).owners.includes(data.ownerId)) throw new HdtError('invalid_input');
  await withActor(ctx.actor, (tx) => writeSettingTx(tx, SETTING, data));
}

async function access(ctx: StaffContext, write = false) {
  if (!canUseCare(ctx)) throw new HdtError('forbidden');
  const settings = await config();
  if (!settings.enabled && (write || ctx.actor.staffRole !== 'admin')) throw new HdtError('forbidden');
  const [ids, people] = await Promise.all([pilotOrgIds(), team(settings.ownerId)]);
  return { settings, ids, people };
}

/** Запись из контакта проверяет те же права и область, что и ручное изменение дела. */
export async function careTeamForContact(ctx: StaffContext, orgId: string) {
  const { ids, people } = await access(ctx, true);
  if (!ids.includes(orgId)) throw new HdtError('not_found');
  return people;
}

export async function openCare(ctx: StaffContext, input: unknown, now = new Date()) {
  const { ids, people } = await access(ctx, true);
  const cmd = parseInput(careOpenInput, input);
  if (!ids.includes(cmd.orgId)) throw new HdtError('not_found');
  return withActor(ctx.actor, async (tx) => {
    const [org] = await careOrgsTx(tx, [cmd.orgId]);
    if (!org) throw new HdtError('not_found');
    await lockCareTx(tx, org.orgId);
    return openCareTx(
      tx,
      org.orgId,
      org.category,
      people,
      now,
      { kind: cmd.reason, key: cmd.commandId, stats: { version: 1 } },
      { actor: ctx.actor, cmd },
    );
  });
}

export async function changeCare(ctx: StaffContext, input: unknown, now = new Date()) {
  const { ids, people } = await access(ctx, true);
  const cmd = parseInput(careChangeInput, input);
  return withActor(ctx.actor, async (tx) => {
    const [row] = await tx.select({ orgId: careCases.orgId }).from(careCases).where(eq(careCases.caseId, cmd.caseId));
    if (!row || !ids.includes(row.orgId) || !(await careOrgsTx(tx, [row.orgId])).length)
      throw new HdtError('not_found');
    await lockCareTx(tx, row.orgId);
    return changeCareTx(tx, ctx.actor, row.orgId, cmd, people, now);
  });
}

const queryInput = z.strictObject({
  q: z.string().trim().max(100).optional(),
  mine: z.boolean().optional(),
  risk: z.boolean().optional(),
  overdue: z.boolean().optional(),
  status: z.enum(CARE_STATUSES).optional(),
  orgId: z.uuid().optional(),
  before: z.uuid().optional(),
  category: z.enum(['A', 'B', 'C', 'D']).optional(),
  ownerId: z.union([z.uuid(), z.literal('free')]).optional(),
  signal: z.enum([...CLIENT_FLAGS, ...activityKinds, 'leaving', 'problem', 'other']).optional(),
});

/** В пилоте до 20 организаций и по одному открытому делу на каждую. Курсор нужен только для архива. */
export async function careBoard(ctx: StaffContext, input: unknown, now = new Date()) {
  const { ids, people, settings } = await access(ctx);
  const q = parseInput(queryInput, input);
  const result = await withActor(ctx.actor, async (tx) => {
    const orgs = await careOrgsTx(tx, ids);
    // Ищем только внутри разрешённого пилота, до курсора и подсчёта архивных дел.
    const needle = q.q?.toLowerCase();
    const selected = orgs.filter(
      (o) => (!q.orgId || o.orgId === q.orgId) && (!q.category || o.category === q.category) &&
        (!needle || searchRank(o.name,needle,'name') !== null || o.externalCompanyId?.toLowerCase().includes(needle)),
    );
    const byId = new Map(selected.map((o) => [o.orgId, o]));
    const filter = and(
      inArray(careCases.orgId, [...byId.keys()]),
      q.status ? eq(careCases.status, q.status) : isNull(careCases.closedOn),
      q.mine ? (q.status === 'closed' ? eq(careCases.ownerId, ctx.actor.userId) : undefined)
        : q.ownerId === 'free' ? isNull(careCases.ownerId)
        : q.ownerId ? eq(careCases.ownerId, q.ownerId) : undefined,
      q.overdue || q.risk ? isNull(careCases.closedOn) : undefined,
      q.signal
        ? inArray(
            careCases.caseId,
            tx
              .select({ id: careSignals.caseId })
              .from(careSignals)
              .where(
                and(
                  eq(careSignals.signalKind, q.signal),
                  q.status === 'closed' ? undefined : isNull(careSignals.clearedOn),
                ),
              ),
          )
        : undefined,
    );
    const [total] =
      q.status !== 'closed'
        ? []
        : await tx
            .select({ n: sql<number>`count(*)::int` })
            .from(careCases)
            .where(filter);
    const items = await tx
      .select()
      .from(careCases)
      .where(and(filter, q.before && q.status === 'closed' ? sql`${careCases.caseId} < ${q.before}` : undefined))
      .orderBy(desc(careCases.caseId))
      .limit(51);
    const signals = await tx
      .select({ caseId: careSignals.caseId, kind: careSignals.signalKind, cleared: careSignals.clearedOn })
      .from(careSignals)
      .where(
        inArray(
          careSignals.caseId,
          items.map((i) => i.caseId),
        ),
      );
    // Для действующего пилота в выборке все открытые дела (до 20). Архив остаётся постраничным.
    const scope = items
      .slice(0, 50)
      .map((row) => {
        const org = byId.get(row.orgId)!;
        const list = signals.filter((s) => s.caseId === row.caseId);
        const active = list.filter((s) => !s.cleared).map((s) => s.kind);
        const risk = row.closedOn ? null : careRisk(active);
        return {
          ...row,
          category: org.category,
          name: org.name,
          company: org.externalCompanyId,
          signals: [...new Set(row.closedOn ? list.map((s) => s.kind) : active)],
          risk,
          high: org.category === 'A' || !!risk,
          ...careTiming(row, now),
        };
      });
    const counts = q.status === 'closed' ? null : {
      mine: scope.filter(row => row.ownerId === ctx.actor.userId).length,
      risk: scope.filter(row => row.risk).length,
      overdue: scope.filter(row => row.overdue).length,
    };
    const rows = scope.filter((row) => (!q.mine || row.ownerId === ctx.actor.userId) && (!q.risk || row.risk) && (!q.overdue || row.overdue));
    if (q.status !== 'closed')
      rows.sort(
        (a, b) =>
          Number(b.overdue) - Number(a.overdue) ||
          Number(b.category === 'A') - Number(a.category === 'A') ||
          Number(b.high) - Number(a.high) ||
          (a.deadline?.getTime() ?? Infinity) - (b.deadline?.getTime() ?? Infinity) ||
          a.caseId.localeCompare(b.caseId),
      );
    return {
      orgs,
      rows,
      counts,
      total: q.status === 'closed' ? (total?.n ?? 0) : rows.length,
      next: items.length > 50 ? rows.at(-1)?.caseId : null,
    };
  });
  return { ...result, staff: people.staff, settings, duty: people.duty };
}

export async function careDetail(ctx: StaffContext, input: unknown) {
  const { ids, people, settings } = await access(ctx);
  const caseId = parseInput(z.uuid(), input);
  return withActor(ctx.actor, async (tx) => {
    const [item] = await tx.select().from(careCases).where(eq(careCases.caseId, caseId));
    if (!item || !ids.includes(item.orgId)) throw new HdtError('not_found');
    const [org] = await careOrgsTx(tx, [item.orgId]);
    if (!org) throw new HdtError('not_found');
    const signals = await tx
      .select()
      .from(careSignals)
      .where(eq(careSignals.caseId, caseId))
      .orderBy(desc(careSignals.detectedOn));
    const events = await tx
      .select({
        eventId: careEvents.eventId,
        eventKind: careEvents.eventKind,
        eventOn: careEvents.eventOn,
        actorId: careEvents.actorId,
        channel: careEvents.channel,
        note: careEvents.note,
        ticketNumber: tickets.number,
        linkedTicket: tickets.ticketId,
        details: careEvents.details,
      })
      .from(careEvents)
      .leftJoin(tickets, and(eq(tickets.ticketId, careEvents.ticketId), eq(tickets.orgId, careEvents.orgId)))
      .where(eq(careEvents.caseId, caseId))
      .orderBy(desc(careEvents.eventOn), desc(careEvents.eventId));
    const risk = item.closedOn ? null : careRisk(signals.filter((s) => !s.clearedOn).map((s) => s.signalKind));
    return {
      item,
      org,
      signals,
      events,
      risk,
      timing: careTiming(item, new Date()),
      staff: people.staff,
      enabled: settings.enabled,
    };
  });
}

/** Диагностика перед включением. Только чтение под учётной записью администратора. */
export async function previewCare(ctx: StaffContext, now = new Date()) {
  if (!canUseCare(ctx) || ctx.actor.staffRole !== 'admin') throw new HdtError('forbidden');
  const { ids, people, settings } = await access(ctx);
  const orgs = await withActor(ctx.actor, (tx) => careOrgsTx(tx, ids));
  const rules = await preventionConfig();
  const observation = await withActor(ctx.actor, (tx) => observeTx(tx, now, rules));
  const rows = [];
  for (const org of orgs) {
    const health = await orgHealth(ctx, org.orgId, now);
    if (!health) throw new HdtError('forbidden');
    const source = observation.forOrg(org.orgId);
    const flags = [...health.flags, ...source.flags];
    rows.push({ orgId: org.orgId, name: org.name, issues: source.issues, flags, risk: careRisk(flags) });
  }
  const { expected, baseline, day, previous, planned } = observation;
  const jobs = await withActor(ctx.actor, (tx) => careJobsTx(tx, now));
  const control = { enabled: settings.enabled, expected, baseline, day, previous, planned, jobs, rules,
    dutyName: people.staff.find((person) => person.userId === people.duty)?.name,
    recipients: people.admins.length, supervisors: people.supervisors.length };
  return { rows, duty: people.duty, inactive: ids.length - orgs.length, control };
}

export async function runCare(actor: SystemActor, now: Date) {
  if (actor?.type !== 'system' || !['care.evaluate', 'care.due'].includes(actor.job)) throw new HdtError('forbidden');
  const settings = await config();
  if (!settings.enabled) return;
  const [ids, people] = await Promise.all([pilotOrgIds(), team(settings.ownerId)]);
  const words = actor.job === 'care.evaluate' ? await competitorWords() : [];
  const rules = await preventionConfig();
  const observation = actor.job === 'care.evaluate' && ids.length && Object.values(rules).some(Boolean)
    ? await withActor(actor, (tx) => observeTx(tx, now, rules)) : null;
  const window = (days: number) => ({ from: new Date(now.getTime() - days * 86400000), to: now });
  let missing = false;
  for (const id of ids) {
    if (!(await config()).enabled) return;

    await withActor(actor, async (tx) => {
      const [org] = await careOrgsTx(tx, [id]);
      if (!org) return;
      await lockCareTx(tx, id);
      if (actor.job === 'care.evaluate') {
        const health = await careHealthTx(tx, actor, id, now, words);
        // Ключ по событию, не по дате запуска: повторный расчёт прежнего окна не создаёт дело.
        const evidence = await Promise.all(
          health.flags.map(async (kind) => {
            let key: string | undefined;
            if (kind === 'competitor') key = health.lastMention;
            else if (kind === 'nps_detractor') {
              const [n] = await tx
                .select({ id: npsResponses.responseId })
                .from(npsResponses)
                .where(
                  and(eq(npsResponses.orgId, id), eq(npsResponses.state, 'answered'), sql`${npsResponses.score} <= 6`),
                )
                .orderBy(desc(npsResponses.answeredOn), desc(npsResponses.responseId))
                .limit(1);
              key = n?.id;
            } else if (kind === 'reopened' || kind === 'low_ratings') {
              const [e] = await tx
                .select({ id: ticketEvents.eventId })
                .from(ticketEvents)
                .innerJoin(tickets, eq(tickets.ticketId, ticketEvents.ticketId))
                .where(
                  and(
                    inPeriod({ ...window(CLIENT_HEALTH_DAYS), orgId: id }),
                    isNull(tickets.mergedIntoId),
                    kind === 'reopened'
                      ? and(
                          eq(ticketEvents.kind, 'status'),
                          sql`${ticketEvents.payload}->>'from'='resolved' and ${ticketEvents.payload}->>'to'<>'closed'`,
                        )
                      : and(eq(ticketEvents.kind, 'rated'), sql`${tickets.csatScore}<=3`),
                  ),
                )
                .orderBy(desc(ticketEvents.eventId))
                .limit(1);
              key = e?.id;
            } else {
              const [t] = await tx
                .select({
                  id: tickets.ticketId,
                  first: firstResponseBreach(now),
                  resolution: resolutionBreach(now),
                })
                .from(tickets)
                .where(
                  and(
                    inPeriod({
                      ...window(kind === 'volume_spike' ? CLIENT_SPIKE_DAYS : CLIENT_HEALTH_DAYS),
                      orgId: id,
                    }),
                    isNull(tickets.mergedIntoId),
                    kind === 'sla_breaches'
                      ? sql`(${firstResponseBreach(now)} is not null or ${resolutionBreach(now)} is not null)`
                      : undefined,
                  ),
                )
                .orderBy(
                  kind === 'sla_breaches'
                    ? desc(sql`greatest(${firstResponseBreach(now)},${resolutionBreach(now)})`)
                    : desc(tickets.createdOn),
                  desc(tickets.ticketId),
                )
                .limit(1);
              key =
                t && kind === 'sla_breaches'
                  ? t.id + '-' + Math.max(t.first?.getTime() ?? 0, t.resolution?.getTime() ?? 0)
                  : t?.id;
            }
            return { kind, key: key ?? kind, stats: { ...health.stats, version: 1 } };
          }),
        );
        const activity = observation?.forOrg(id);
        if (activity?.issues.some((issue) => issue !== 'history')) missing = true;
        // Пропуск в источнике не доказывает исчезновение уже замеченного риска.
        const observedKinds = activityKinds.filter((kind) => kind === 'licences_drop'
          ? !rules.seats || activity?.drop !== 'unknown'
          : !rules.logins || activity?.quiet !== 'unknown');
        await evaluateTx(tx, id, org.category, people, now,
          [...evidence, ...(activity?.evidence ?? [])], [...CLIENT_FLAGS, ...observedKinds]);
        if (rules.calendar && activity?.due && activity.step)
          await calendarTx(tx, id, people, activity.due, activity.step);
      }
      await dueCareTx(tx, id, org.category, people, now);
    });
  }
  if (missing && (await config()).enabled) {
    await withActor(actor, (tx) => careDataAlertTx(tx, people.admins, now));
  }
}
