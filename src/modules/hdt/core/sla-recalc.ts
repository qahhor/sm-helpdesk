import 'server-only';
import { and, asc, eq, gt, isNotNull, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { type StaffActor, type SystemActor, withActor } from '@/db/with-actor';
import { writeAudit } from '@/modules/hdc/api';
import { readSlaConfig, type SlaConfig } from '@/modules/hdr/api';
import { SERVICE_ORG_ID } from '@/modules/hdu/api/guests';
import { tickets } from '../schema';
import { clockCalendar, dueByTerms, slaStarts, soonMoment } from './sla';

// Модуль hdt, слой core: пересчёт сроков открытых обращений после правки графика и праздников (план HDR2, 0.3; уточняет
// решение 0032). Обещанные минуты и дни лежат на обращении (sla_terms), меняется только календарь. Отметка нарушения не
// снимается: нарушение было по тому графику, который действовал тогда. Срок уже данного первого ответа не двигается.

/** Обращений в одной транзакции: строки заблокированы, пока пачка считается. */
const BATCH = 100;
/** Предпросмотр смотрит не больше стольких обращений: экран не должен ждать обхода большой базы. */
export const RECALC_PREVIEW_MAX = 5000;

const columns = {
  ticketId: tickets.ticketId,
  orgId: tickets.orgId,
  createdOn: tickets.createdOn,
  boundOn: tickets.boundOn,
  aiHandoffOn: tickets.aiHandoffOn,
  mode: tickets.mode,
  liveSlaOn: tickets.liveSlaOn,
  callbackSlaOn: tickets.callbackSlaOn,
  aiState: tickets.aiState,
  pausedOn: tickets.slaPausedOn,
  pausedMinutes: tickets.slaPausedMinutes,
  firstRespondedOn: tickets.firstRespondedOn,
  firstDue: tickets.firstResponseDueOn,
  firstBreachedOn: tickets.firstResponseBreachedOn,
  resolutionDue: tickets.resolutionDueOn,
  resolutionBreachedOn: tickets.resolutionBreachedOn,
  terms: tickets.slaTerms,
};

/**
 * Пачка открытых обращений по идентификатору. Без sla_terms сроки посчитаны до миграции 0606 или ещё не посчитаны: такие
 * обновит их следующее событие или минутная задача.
 */
function batchTx(tx: Tx, after: string | null, limit: number) {
  return tx
    .select(columns)
    .from(tickets)
    .where(and(sql`${tickets.status} not in ('resolved', 'closed')`, isNotNull(tickets.slaTerms), after ? gt(tickets.ticketId, after) : undefined))
    .orderBy(asc(tickets.ticketId))
    .limit(limit);
}
type Row = Awaited<ReturnType<typeof batchTx>>[number];

const moved = (a: Date, b: Date | null) => a.getTime() !== b?.getTime();

/** Новые сроки обращения или null, если они прежние. */
function recalculated(t: Row, calendar: SlaConfig['calendar']) {
  const terms = t.terms;
  if (!terms) return null;
  const starts = slaStarts(t);
  const due = dueByTerms(starts, terms, t.pausedMinutes, calendar);
  const first = t.firstRespondedOn === null && moved(due.firstResponseDueOn, t.firstDue) ? due.firstResponseDueOn : null;
  const resolution = moved(due.resolutionDueOn, t.resolutionDue) ? due.resolutionDueOn : null;
  return first || resolution ? { first, resolution, starts, cal: clockCalendar(terms.clock, calendar) } : null;
}

/** Новый срок уже прошёл, и минутная задача отметит его нарушенным: те же условия, что у отметки нарушений. */
function becomesLate(t: Row, next: NonNullable<ReturnType<typeof recalculated>>, now: Date): boolean {
  const past = (due: Date | null, before: Date | null) => due !== null && due < now && (before === null || before >= now);
  const firstRuns = t.aiState !== 'active' && t.firstBreachedOn === null && (t.orgId !== SERVICE_ORG_ID || t.callbackSlaOn !== null || (t.mode === 'live' && t.liveSlaOn !== null));
  const resolutionRuns = t.pausedOn === null && t.resolutionBreachedOn === null && t.orgId !== SERVICE_ORG_ID;
  return (firstRuns && past(next.first, t.firstDue)) || (resolutionRuns && past(next.resolution, t.resolutionDue));
}

export type RecalcPreview = { checked: number; changed: number; late: number; more: boolean };

/** Сколько обращений затронет пересчёт. Ничего не пишет. more: открытых больше предела, числа неполные. */
export async function previewRecalcTx(actor: StaffActor, now: Date): Promise<RecalcPreview> {
  return withActor(actor, async (tx) => {
    const { calendar } = await readSlaConfig(tx);
    const rows = await batchTx(tx, null, RECALC_PREVIEW_MAX + 1);
    const result = { checked: 0, changed: 0, late: 0, more: rows.length > RECALC_PREVIEW_MAX };
    for (const row of rows.slice(0, RECALC_PREVIEW_MAX)) {
      result.checked += 1;
      const next = recalculated(row, calendar);
      if (!next) continue;
      result.changed += 1;
      if (becomesLate(row, next, now)) result.late += 1;
    }
    return result;
  });
}

/** Пересчёт пачками, каждая своей транзакцией. Повтор после сбоя безопасен: посчитанные обращения уже не меняются. */
export async function recalcAllTx(actor: SystemActor, requestedBy: string | null): Promise<{ checked: number; changed: number }> {
  const total = { checked: 0, changed: 0 };
  for (let after: string | null = null; ; ) {
    const last: string | null = await withActor(actor, async (tx) => {
      const { calendar } = await readSlaConfig(tx);
      const rows = await batchTx(tx, after, BATCH).for('update');
      for (const t of rows) {
        const next = recalculated(t, calendar);
        if (!next) continue;
        await tx
          .update(tickets)
          .set({
            // Момент "срок скоро" взводится заново вместе со сдвинутым сроком, как при обычном расчёте.
            ...(next.first ? { firstResponseDueOn: next.first, firstResponseSoonOn: soonMoment(next.starts.firstResponse, next.first, next.cal) } : {}),
            ...(next.resolution ? { resolutionDueOn: next.resolution, resolutionSoonOn: soonMoment(next.starts.resolution, next.resolution, next.cal) } : {}),
          })
          .where(eq(tickets.ticketId, t.ticketId));
        total.changed += 1;
      }
      total.checked += rows.length;
      return rows.length === BATCH ? rows.at(-1)!.ticketId : null;
    });
    if (last === null) break;
    after = last;
  }
  await withActor(actor, (tx) => writeAudit(tx, { action: 'sla.recalculated', objectType: 'business_calendar', objectId: 'default', diff: { requestedBy, ...total } }));
  return total;
}
