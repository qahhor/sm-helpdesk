import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { cleanUserText } from '@/modules/hdc/pref';
import { namesOf, type StaffContext } from '@/modules/hdu/api';
import { orgFactsTx } from '@/modules/hdu/api/automation';
import {
  lineEventsTx,
  lowRatingsTx,
  finishedTx,
  type Range,
  resolvedRowsTx,
  respondedRowsTx,
  saveCsatReviewTx,
  sourceCountersTx,
} from '../../core/metrics';
import { HdtError } from '../../error';
import { numberInput, parseInput } from '../../input';
import {
  channelOfSource,
  combineCounters,
  type Line,
  LINES,
  lineUsage,
  percent,
  type Period,
  TICKET_CHANNELS,
  type TicketChannel,
} from '../../metrics-util';
import { workingMinutesBetween } from '../../sla';
import {
  CSAT_REVIEW_MAX,
  LOW_RATINGS_LIMIT,
  METRICS_ROW_CAP,
  type MetricsOverview,
  calendarOf,
  canReviewCsat,
  metricsLineOf,
  overviewOf,
  requireStaff,
  resolutionMinutes,
  resolvePeriod,
  timing,
  withoutProblemsOf,
} from './shared';

// Показатели поддержки, модуль hdt, слой api (план M8, задача 9; разбиение по темам: план HDT1, К9). Внешний
// вход прежний: api/metrics.ts. Права проверяются здесь, кеша нет: каждый показ считает заново.
// Страница показателей: сводка, источники, каналы, линии, низкие оценки и заметка о разборе оценки.

export type ChannelRow = {
  channel: TicketChannel;
  count: number;
  percent: number | null;
  resolved: number;
  firstResponsePercent: number | null;
  resolutionPercent: number | null;
  csatAverage: number | null;
};
export type LineRow = {
  line: Line;
  resolved: number;
  percent: number | null;
  visited: number;
  averageMinutes: number | null;
};
export type LowRating = {
  number: number;
  orgName: string | null;
  assigneeName: string | null;
  score: number;
  reason: string | null;
  comment: string | null;
  createdOn: Date;
  reviewNote: string | null;
  reviewedByName: string | null;
  reviewedOn: Date | null;
};
export type MetricsView = {
  period: Period;
  /** Обращения, привязанные к известным проблемам, исключены (FR-KP-13). */
  withoutProblems: boolean;
  /** Срез поддержки или продаж (EXT1-5). */
  line: 'support' | 'sales';
  timeZone: string;
  overview: MetricsOverview;
  sources: { source: string; count: number; percent: number | null }[];
  /** Каналы в постоянном порядке TICKET_CHANNELS, пустые тоже (FR-MET-10). */
  channels: ChannelRow[];
  lines: { resolved: number; rows: LineRow[]; returns: number };
  lowRatings: { items: LowRating[]; capped: boolean };
  /** Время и линии посчитаны по первым METRICS_ROW_CAP обращениям периода: обращений больше. */
  capped: boolean;
};

/**
 * Страница показателей: сводка, источники, линии, низкие оценки. Видят все сотрудники (решение 14).
 * Время первого ответа и решения считается в рабочих минутах тем же календарём, что сроки SLA. Рабочее время между
 * двумя моментами в SQL не выразить (календарь и праздники лежат в настройках), поэтому оно считается в коде по
 * строкам периода, не больше METRICS_ROW_CAP строк.
 */
export async function getMetrics(
  ctx: StaffContext,
  input: unknown,
  now: Date = new Date(),
): Promise<MetricsView> {
  requireStaff(ctx);
  const { period, config } = await resolvePeriod(ctx, input, now);
  const withoutProblems = withoutProblemsOf(input);
  const line = metricsLineOf(ctx, input);
  const range: Range = {
    from: period.from,
    to: period.to,
    withoutProblems,
    line,
  };
  const { bySource, finished, responded, resolved, events, low } =
    await withActor(ctx.actor, async (tx) => {
      const resolvedRows = await resolvedRowsTx(tx, range, METRICS_ROW_CAP + 1);
      return {
        bySource: await sourceCountersTx(tx, range, now),
        finished: await finishedTx(tx, range),
        responded: await respondedRowsTx(tx, range, METRICS_ROW_CAP + 1),
        resolved: resolvedRows,
        events: await lineEventsTx(
          tx,
          resolvedRows.slice(0, METRICS_ROW_CAP).map((row) => row.ticketId),
        ),
        low: await lowRatingsTx(tx, range, LOW_RATINGS_LIMIT + 1),
      };
    });
  // Сводка, источники и каналы из одного просмотра по источникам (замер подготовки M9, задача 4).
  const counters = combineCounters(bySource);
  const sources = bySource.map((row) => ({
    source: row.source,
    count: row.created,
  }));
  const channels = TICKET_CHANNELS.flatMap((channel) => {
    const rows = bySource.filter(
      (row) => channelOfSource(row.source) === channel,
    );
    return rows.length > 0 ? [{ channel, ...combineCounters(rows) }] : [];
  });
  const capped =
    responded.length > METRICS_ROW_CAP || resolved.length > METRICS_ROW_CAP;
  const respondedRows = responded.slice(0, METRICS_ROW_CAP);
  const resolvedRows = resolved.slice(0, METRICS_ROW_CAP);

  const perLine = new Map<
    Line,
    { resolved: number; visited: number; minutes: number }
  >(LINES.map((line) => [line, { resolved: 0, visited: 0, minutes: 0 }]));
  let returns = 0;
  for (const row of resolvedRows) {
    const usage = lineUsage(
      row,
      events.get(row.ticketId) ?? [],
      calendarOf(config, row.priority),
    );
    returns += usage.returns;
    (perLine.get(usage.resolvedLine) as { resolved: number }).resolved += 1;
    for (const line of LINES) {
      const spent = usage.minutes[line];
      if (spent === undefined) continue;
      const total = perLine.get(line) as { visited: number; minutes: number };
      total.visited += 1;
      total.minutes += spent;
    }
  }

  const lowRows = low.slice(0, LOW_RATINGS_LIMIT);
  const orgs = await withActor(ctx.actor, (tx) =>
    orgFactsTx(
      tx,
      lowRows.map((row) => row.orgId),
    ),
  );
  const people = await namesOf(
    ctx.actor,
    lowRows
      .flatMap((row) => [row.assigneeId, row.reviewedBy])
      .filter((id): id is string => id !== null),
  );
  const total = counters.created;
  return {
    period,
    withoutProblems,
    line,
    timeZone: config.calendar.timeZone,
    overview: overviewOf(
      counters,
      finished,
      timing(
        respondedRows.map((row) =>
          workingMinutesBetween(
            row.createdOn,
            row.firstRespondedOn,
            calendarOf(config, row.priority),
          ),
        ),
      ),
      timing(resolvedRows.map((row) => resolutionMinutes(row, config))),
    ),
    sources: sources
      .map((row) => ({ ...row, percent: percent(row.count, total) }))
      .sort((a, b) => b.count - a.count || a.source.localeCompare(b.source)),
    channels: TICKET_CHANNELS.map((channel) => {
      const row = channels.find((item) => item.channel === channel);
      return {
        channel,
        count: row?.created ?? 0,
        percent: percent(row?.created ?? 0, total),
        resolved: row?.resolved ?? 0,
        firstResponsePercent: row
          ? percent(row.firstResponseOk, row.firstResponseTotal)
          : null,
        resolutionPercent: row
          ? percent(row.resolutionOk, row.resolutionTotal)
          : null,
        csatAverage: row?.csatAverage ?? null,
      };
    }),
    lines: {
      resolved: resolvedRows.length,
      rows: LINES.map((line) => {
        const row = perLine.get(line) as {
          resolved: number;
          visited: number;
          minutes: number;
        };
        return {
          line,
          resolved: row.resolved,
          percent: percent(row.resolved, resolvedRows.length),
          visited: row.visited,
          averageMinutes: row.visited > 0 ? row.minutes / row.visited : null,
        };
      }),
      returns,
    },
    lowRatings: {
      items: lowRows.map((row) => ({
        number: row.number,
        orgName: orgs.get(row.orgId)?.name ?? null,
        assigneeName: row.assigneeId
          ? (people.get(row.assigneeId) ?? null)
          : null,
        score: row.score,
        reason: row.reason,
        comment: row.comment,
        createdOn: row.createdOn,
        reviewNote: row.reviewNote,
        reviewedByName: row.reviewedBy
          ? (people.get(row.reviewedBy) ?? null)
          : null,
        reviewedOn: row.reviewedOn,
      })),
      capped: low.length > LOW_RATINGS_LIMIT,
    },
    capped,
  };
}

const reviewInput = z.object({
  number: numberInput,
  note: z.string().overwrite(cleanUserText).trim().min(1).max(CSAT_REVIEW_MAX),
});

/** Заметка о разборе низкой оценки (FR-MET-07): Customer Care и администратор, только к оценке от 1 до 3. */
export async function saveCsatReview(
  ctx: StaffContext,
  input: unknown,
): Promise<void> {
  if (!canReviewCsat(ctx)) throw new HdtError('forbidden');
  const data = parseInput(reviewInput, input);
  await saveCsatReviewTx(ctx.actor, data.number, data.note);
}
