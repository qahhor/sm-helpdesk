import 'server-only';
import { and, asc, desc, eq, gte, inArray, isNotNull, lt, lte, min, or } from 'drizzle-orm';
import * as z from 'zod';
import type { Tx } from '@/db/client';
import { withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdc/api';
import { careOrgsTx, staffRoster } from '@/modules/hdu/api/automation';
import { measureCare, type CareActivity, type CareDelay } from '../care-performance';
import { measureWarnings, type WarnedCase } from '../care-warnings';
import { HdtError } from '../error';
import { parseInput } from '../input';
import { careCases, careEvents, careImports, careLosses, careOutcomes, careReminders } from '../schema';
import { canSeeCare } from './client-care';
import { monthKey } from './care-import';
import { pilotOrgIds } from './metrics/pilot';

export { isHdtError } from '../error';

export function previousMonth(date = new Date()) {
  const local = new Date(date.getTime() + 5 * 3600000);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
}

const delayQuery = z.strictObject({
  stage: z.enum(['all', 'contact', 'review']),
  page: z.int().positive().max(2147483647).default(1),
});

// Общие счётчики сохраняют всю когорту. Названия, ссылки и сроки доступны
// на тех же условиях, что в карточке дела. Сначала отбор, затем разбиение на страницы.
async function delayPage(
  tx: Tx,
  query: z.infer<typeof delayQuery>,
  delays: CareDelay[],
  pilot: string[],
  names: Map<string, string>,
  importId: string | undefined,
  payments: ReadonlyMap<string, { payerRef: string }>,
) {
  const { stage, page } = query;
  const size = 25;
  const matching = delays.filter((d) => stage === 'all' || d.stage === stage);
  const orgs = new Map((await careOrgsTx(tx, pilot)).map((o) => [o.orgId, o.name]));
  const visible = matching
    .filter((d) => orgs.has(d.orgId))
    .sort((a, b) => Number(!!a.actual) - Number(!!b.actual) || +a.due - +b.due || a.caseId.localeCompare(b.caseId));
  const offset = (page - 1) * size;
  if (page > 1 && offset >= visible.length) throw new HdtError('not_found');
  const portion = visible.slice(offset, offset + size);
  const refs = portion.flatMap((d) => payments.get(d.orgId)?.payerRef ?? []);
  const losses =
    importId && refs.length
      ? await tx
          .select({
            ref: careLosses.payerRef,
            id: careLosses.lossId,
            code: careLosses.payerKey,
            reason: careLosses.reasonCode,
          })
          .from(careLosses)
          .where(and(eq(careLosses.importId, importId), inArray(careLosses.payerRef, refs)))
      : [];
  const byRef = new Map(losses.map((l) => [l.ref, l]));
  return {
    stage,
    page,
    total: matching.length,
    hidden: matching.length - visible.length,
    more: offset + size < visible.length,
    rows: portion.map(({ orgId, actorId, ...row }) => {
      const loss = byRef.get(payments.get(orgId)?.payerRef ?? '');
      return {
        ...row,
        branch: orgs.get(orgId),
        actor: actorId ? names.get(actorId) : null,
        code: loss?.code,
        lossId: loss?.id,
        reason: loss?.reason,
      };
    }),
  };
}

export async function monthReport(
  ctx: StaffContext, month: unknown, version?: unknown, detail?: unknown, warningPeriod?: unknown,
) {
  if (!(await canSeeCare(ctx))) throw new HdtError('forbidden');
  const { period, revision, filter, window } = parseInput(
    z.strictObject({
      period: monthKey,
      revision: z.int().positive().max(2147483647).optional(),
      filter: delayQuery.optional(),
      window: z.enum(['month', 'prior']).default('month'),
    }),
    { period: month, revision: version, filter: detail, window: warningPeriod },
  );
  const first = period + '-01';
  const start = new Date(first + 'T00:00:00+05:00');
  const end = new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5)), 1, -5));
  const now = new Date();
  const names = new Map((await staffRoster()).map((s) => [s.userId, s.name]));
  const pilot = filter ? await pilotOrgIds() : [];
  return withActor(ctx.actor, async (tx) => {
    const history = await tx
      .select()
      .from(careImports)
      .where(eq(careImports.period, first))
      .orderBy(desc(careImports.revision));
    const selected = revision ? history.find((r) => r.revision === revision) : history[0];
    if (revision && !selected) throw new HdtError('not_found');
    const versions = history.map((r) => ({
      revision: r.revision,
      source: r.source,
      asOf: r.asOf,
      createdOn: r.createdOn,
      author: names.get(r.approvedBy),
      reason: r.reason,
    }));
    // Первое предупреждение по делу, а не записи по адресатам. Сначала минимум за историю,
    // затем границы периода, чтобы повторная отправка не переносила дело в другой месяц.
    const from = window === 'prior' ? new Date(+start - 30 * 86400000) : start;
    const until = window === 'prior' ? start : end;
    const warnings = tx
      .select({
        caseId: careReminders.caseId,
        orgId: careReminders.orgId,
        firstOn: min(careReminders.sentOn).as('first_warning'),
      })
      .from(careReminders)
      .where(and(
        inArray(careReminders.reminderKind, ['risk_task', 'risk_unassigned']),
        lt(careReminders.sentOn, until),
      ))
      .groupBy(careReminders.caseId, careReminders.orgId)
      .having(gte(min(careReminders.sentOn), from))
      .as('warnings');
    const rows = await tx
      .select({
        id: careCases.caseId,
        alertedOn: warnings.firstOn,
        orgId: careCases.orgId,
        detectedOn: careCases.detectedOn,
        closedOn: careCases.closedOn,
        contactDueOn: careCases.contactDueOn,
        reasonCode: careCases.reasonCode,
        outcomeCode: careCases.outcomeCode,
        kind: careEvents.eventKind,
        on: careEvents.eventOn,
        actorId: careEvents.actorId,
      })
      .from(careCases)
      .leftJoin(warnings, and(eq(warnings.caseId, careCases.caseId), eq(warnings.orgId, careCases.orgId)))
      .leftJoin(
        careEvents,
        and(
          eq(careCases.caseId, careEvents.caseId),
          eq(careCases.orgId, careEvents.orgId),
          lte(careEvents.eventOn, now),
        ),
      )
      .where(and(
        or(gte(careCases.detectedOn, start), selected && !filter ? isNotNull(warnings.firstOn) : undefined),
        lt(careCases.detectedOn, end),
        lte(careCases.detectedOn, now),
      ))
      .orderBy(asc(careEvents.eventOn), asc(careEvents.eventId));
    const cases = new Map<string, CareActivity>();
    const warned = new Map<string, WarnedCase>();
    for (const row of rows) {
      const item: CareActivity = cases.get(row.id) ?? {
        id: row.id,
        orgId: row.orgId,
        detectedOn: row.detectedOn,
        closedOn: row.closedOn,
        contactDueOn: row.contactDueOn,
        reasonCode: row.reasonCode,
        outcomeCode: row.outcomeCode,
        events: [],
      };
      if (row.kind && row.on) item.events.push({ kind: row.kind, on: row.on, actorId: row.actorId });
      if (row.alertedOn && !cases.has(row.id) && !(row.outcomeCode === 'false_alarm' && row.closedOn && row.closedOn < end))
        warned.set(row.id, { ...item, alertedOn: row.alertedOn });
      cases.set(row.id, item);
    }
    const outcomes = selected
      ? await tx.select().from(careOutcomes).where(eq(careOutcomes.importId, selected.importId))
      : [];
    const payments = new Map(outcomes.map((r) => [r.orgId, r]));
    const work = measureCare([...cases.values()].filter((c) => c.detectedOn >= start), payments, end, now);
    const risk = selected && !filter ? measureWarnings([...warned.values()], payments, end) : null;
    const staffRows = <T extends object>(people: Map<string, T>) =>
      [...people].map(([id, stats]) => ({ name: names.get(id), ...stats }));
    const reasons = Object.entries(selected?.totals.reasons ?? {})
      .map(([reason, count]) => ({
        reason,
        count,
        ...(work.byReason.get(reason) ?? { linked: 0, reached: 0, lateContacts: 0, lateReviews: 0 }),
      }))
      .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));
    return {
      reasons,
      delays: filter ? await delayPage(tx, filter, work.delays, pilot, names, selected?.importId, payments) : null,
      period,
      versions,
      current: selected
        ? {
            revision: selected.revision,
            asOf: selected.asOf,
            source: selected.source,
            totals: selected.totals,
            controls: selected.controls,
          }
        : null,
      team: work.team,
      portfolio: work.portfolio,
      staff: staffRows(work.people),
      warnings: risk && {
        window, from, until,
        cases: risk.cases, missing: risk.missing, notInBase: risk.notInBase,
        total: risk.total, withContact: risk.withContact, withoutContact: risk.withoutContact,
        onTime: risk.onTime, late: risk.late,
        renewals: selected?.totals.renewal ? risk.renewals : null,
        beforeDue: selected?.totals.renewal ? risk.beforeDue : null,
        byDue: selected?.totals.renewal ? risk.byDue : null,
        staff: staffRows(risk.people),
      },
    };
  });
}
export type MonthReport = Awaited<ReturnType<typeof monthReport>>;
