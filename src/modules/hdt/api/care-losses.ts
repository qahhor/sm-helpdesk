import 'server-only';
import { and, asc, desc, eq, inArray, lt, lte } from 'drizzle-orm';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import type { Tx } from '@/db/client';
import type { StaffContext } from '@/modules/hdc/api';
import { careOrgsTx, orgFactsTx, staffRoster } from '@/modules/hdu/api/automation';
import { caseDeadlines } from '../care-deadlines';
import { CARE_REASONS } from '../client-care';
import { HdtError } from '../error';
import { parseInput } from '../input';
import { careCases, careEvents, careImports, careLosses, careOutcomes } from '../schema';
import { monthKey } from './care-import';
import { canSeeCare } from './client-care';
import { pilotOrgIds } from './metrics/pilot';

const input = z.strictObject({
  period: monthKey,
  revision: z.int().positive().max(2147483647),
  id: z.uuid().optional(),
  reason: z.enum(CARE_REASONS).optional(),
  page: z.int().positive().max(2000).default(1),
});
const size = 25;
const details = z.object({
  ownerId: z.uuid().nullable().optional(),
  nextDueOn: z.iso.datetime().nullable().optional(),
});

// Только поля отчёта. Тексты, переписка и вложения остаются в карточке дела.
async function history(tx: Tx, ids: string[], period: string, reason: string, staff: Map<string, string>) {
  if (!ids.length) return [];
  const start = new Date(period + '-01T00:00:00+05:00');
  const end = new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5)), 1, -5));
  const now = new Date();
  const cases = await tx
    .select({
      orgId: careCases.orgId,
      id: careCases.caseId,
      detectedOn: careCases.detectedOn,
      contactDueOn: careCases.contactDueOn,
      contactedOn: careCases.contactedOn,
      closedOn: careCases.closedOn,
      reason: careCases.reasonCode,
      outcome: careCases.outcomeCode,
      status: careCases.status,
    })
    .from(careCases)
    .where(and(inArray(careCases.orgId, ids), lt(careCases.detectedOn, end)))
    .orderBy(desc(careCases.detectedOn), asc(careCases.caseId));
  if (!cases.length) return [];
  const events = await tx
    .select({
      id: careEvents.eventId,
      caseId: careEvents.caseId,
      kind: careEvents.eventKind,
      on: careEvents.eventOn,
      actor: careEvents.actorId,
      channel: careEvents.channel,
      details: careEvents.details,
    })
    .from(careEvents)
    .innerJoin(careCases, and(eq(careCases.caseId, careEvents.caseId), eq(careCases.orgId, careEvents.orgId)))
    .where(and(inArray(careCases.orgId, ids), lt(careCases.detectedOn, end), lte(careEvents.eventOn, now)))
    .orderBy(asc(careEvents.eventOn), asc(careEvents.eventId));
  const byCase = Map.groupBy(events, (e) => e.caseId);
  return cases.map((row) => {
    const timeline = (byCase.get(row.id) ?? []).map((e) => {
      const data = details.safeParse(e.details).data;
      return {
        id: e.id,
        kind: e.kind,
        on: e.on,
        channel: e.channel,
        actor: e.actor ? (staff.get(e.actor) ?? null) : null,
        system: e.actor === null,
        after: e.on >= end,
        assigned: e.kind === 'assign' && data?.ownerId ? (staff.get(data.ownerId) ?? null) : null,
        nextOn: data?.nextDueOn && ['attempt', 'contact', 'repeat'].includes(e.kind) ? new Date(data.nextDueOn) : null,
      };
    });
    const timing = caseDeadlines(row, timeline, now);
    return {
      id: row.id,
      orgId: row.orgId,
      detectedOn: row.detectedOn,
      earlier: row.detectedOn < start,
      status: row.status,
      outcome: row.outcome,
      reason: row.reason,
      conflict: !!row.reason && row.reason !== reason,
      events: timeline,
      ...timing,
    };
  });
}

export async function lossReport(ctx: StaffContext, query: unknown) {
  if (!(await canSeeCare(ctx))) throw new HdtError('forbidden');
  const { period, revision, id, page, reason } = parseInput(input, query);
  const [pilot, roster] = id ? await Promise.all([pilotOrgIds(), staffRoster()]) : ([[], []] as const);
  return withActor(ctx.actor, async (tx) => {
    const [version] = await tx
      .select({ key: careImports.importId, asOf: careImports.asOf, totals: careImports.totals })
      .from(careImports)
      .where(and(eq(careImports.period, period + '-01'), eq(careImports.revision, revision)));
    if (!version) throw new HdtError('not_found');
    const [latest] = await tx
      .select({ revision: careImports.revision })
      .from(careImports)
      .where(eq(careImports.period, period + '-01'))
      .orderBy(desc(careImports.revision))
      .limit(1);
    const total = reason ? (version.totals.reasons[reason] ?? 0) : version.totals.lost;
    const [available] = await tx
      .select({ id: careLosses.lossId })
      .from(careLosses)
      .where(eq(careLosses.importId, version.key))
      .limit(1);
    const offset = (page - 1) * size;
    // Публикации до 0570 имеют только отпечатки и связи. Не подставляем вымышленные коды.
    const legacy = !available && total > 0;
    const saved = legacy
      ? []
      : await tx
          .select({
            id: careLosses.lossId,
            code: careLosses.payerKey,
            ref: careLosses.payerRef,
            scope: careLosses.hubScope,
            reason: careLosses.reasonCode,
            dueOn: careLosses.dueOn,
            renewal: careLosses.renewal,
          })
          .from(careLosses)
          .where(
            and(
              eq(careLosses.importId, version.key),
              reason ? eq(careLosses.reasonCode, reason) : undefined,
              id ? eq(careLosses.lossId, id) : undefined,
            ),
          )
          .orderBy(asc(careLosses.payerKey))
          .limit(size)
          .offset(id ? 0 : offset);
    if (!legacy && !saved.length && (id || page > 1)) throw new HdtError('not_found');
    // Для версий с кодами выбираем только филиалы текущей страницы или одной карточки.
    const linked = await tx
      .select({
        id: careOutcomes.outcomeId,
        ref: careOutcomes.payerRef,
        orgId: careOutcomes.orgId,
        reason: careOutcomes.reasonCode,
        dueOn: careOutcomes.dueOn,
        renewal: careOutcomes.renewal,
      })
      .from(careOutcomes)
      .where(
        and(
          eq(careOutcomes.importId, version.key),
          eq(careOutcomes.paidOpen, '1'),
          eq(careOutcomes.paidClose, '0'),
          reason ? eq(careOutcomes.reasonCode, reason) : undefined,
          legacy
            ? undefined
            : inArray(
                careOutcomes.payerRef,
                saved.map((row) => row.ref),
              ),
        ),
      )
      .orderBy(asc(careOutcomes.outcomeId));
    const groups = Map.groupBy(linked, (x) => x.ref);
    const fallback = legacy
      ? [...groups.values()].map(([row]) => ({
          id: row!.id,
          code: null,
          ref: row!.ref,
          scope: 'linked',
          reason: row!.reason ?? 'unknown',
          dueOn: row!.dueOn,
          renewal: row!.renewal,
        }))
      : [];
    const rows = legacy ? (id ? fallback.filter((r) => r.id === id) : fallback.slice(offset, offset + size)) : saved;
    if (!rows.length && (id || page > 1)) throw new HdtError('not_found');
    const orgsFor = (ref: string) => (groups.get(ref) ?? []).map((o) => o.orgId);
    const facts = await orgFactsTx(
      tx,
      rows.flatMap((r) => orgsFor(r.ref)),
    );
    const items = rows.map(({ ref, ...row }) => {
      const orgs = orgsFor(ref);
      return { ...row, branches: orgs.length, names: orgs.map((k) => facts.get(k)?.name ?? null) };
    });
    const count = legacy ? fallback.length : total;
    const info = {
      items,
      period,
      revision,
      asOf: version.asOf,
      current: latest?.revision === revision,
      total,
      reason,
      page,
      more: offset + size < count,
      legacy,
      unavailable: total - count,
    };
    if (!id) return { ...info, detail: null };
    const item = items[0]!;
    const orgs = orgsFor(rows[0]!.ref);
    const allowed = new Set<string>(pilot);
    const visible = await careOrgsTx(
      tx,
      orgs.filter((o) => allowed.has(o)),
    );
    const names = new Map<string, string>(roster.map((s) => [s.userId, s.name]));
    const cases = await history(
      tx,
      visible.map((o) => o.orgId),
      period,
      item.reason,
      names,
    );
    return {
      ...info,
      detail: {
        item,
        hidden: orgs.length - visible.length,
        cases: cases.map(({ orgId, ...row }) => ({ ...row, branch: facts.get(orgId)?.name ?? null })),
      },
    };
  });
}
export type LossReport = Awaited<ReturnType<typeof lossReport>>;
