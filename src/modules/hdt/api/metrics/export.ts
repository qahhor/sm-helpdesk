import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { consumeRateLimit, rateKey } from '@/modules/hdc/api';
import { RATE_RULES } from '../rate-rules';
import { moduleCodesTx } from '@/modules/hdr/api';
import { namesOf, type StaffContext } from '@/modules/hdu/api';
import { orgFactsTx } from '@/modules/hdu/api/automation';
import {
  auditAsStaff,
  lowRatingsTx,
  type Range,
  requestCountUpToTx,
  type RequestRow,
  requestRowsTx,
} from '../../core/metrics';
import { HdtError } from '../../error';
import { parseInput } from '../../input';
import {
  CSV_MAX_ROWS,
  type CsvValue,
  decimal,
  localMinute,
  percent,
  type Period,
} from '../../metrics-util';
import { workingMinutesBetween } from '../../sla';
import {
  METRICS_REPORTS,
  type MetricsReport,
  calendarOf,
  canSeeBreakdown,
  metricsLineOf,
  periodInput,
  resolutionMinutes,
  resolvePeriod,
} from './shared';
import { slaCategoryItems } from './category';
import { breakdownItems } from './breakdown';
import { canSeePilot, pilotSummary } from './pilot';

// Показатели поддержки, модуль hdt, слой api (план M8, задача 9; разбиение по темам: план HDT1, К9). Внешний
// вход прежний: api/metrics.ts. Права проверяются здесь, кеша нет: каждый показ считает заново.
// Выгрузка показателей в CSV.

// org: выгрузка по одной организации (отчёт организации, план SQ1, решение 0424); у сводки пилота не действует.
const exportInput = periodInput.extend({
  report: z.enum(METRICS_REPORTS),
  locale: z.string().max(10).optional(),
  org: z.uuid().optional(),
});

export type MetricsExport = {
  report: MetricsReport;
  period: Period;
  /** Ключи колонок: заголовки на языке сотрудника подставляет обработчик адреса. */
  columns: readonly string[];
  rows: CsvValue[][];
  /** Строк больше CSV_MAX_ROWS: файл говорит об этом первой строкой. */
  truncated: boolean;
};

/** Выгрузка пачками (HDT2, М23): файл ответа пишет queueCsvStream, память не растёт с размером выгрузки. */
export type MetricsExportStream = Omit<MetricsExport, 'rows'> & {
  batches: () => AsyncGenerator<CsvValue[][]>;
};

/** Строк в одной пачке выгрузки обращений. */
const EXPORT_BATCH_ROWS = 2000;

export const EXPORT_COLUMNS = {
  orgs: [
    'org',
    'created',
    'resolved',
    'firstResponsePercent',
    'resolutionPercent',
    'csatCount',
    'csatAverage',
  ],
  modules: [
    'module',
    'created',
    'resolved',
    'firstResponsePercent',
    'resolutionPercent',
    'csatCount',
    'csatAverage',
  ],
  low_ratings: [
    'number',
    'created',
    'org',
    'assignee',
    'score',
    'reason',
    'comment',
    'reviewNote',
    'reviewedBy',
    'reviewed',
  ],
  requests: [
    'number',
    'created',
    'org',
    'module',
    'type',
    'priority',
    'source',
    'status',
    'firstResponseMinutes',
    'resolutionMinutes',
    'firstResponseBreached',
    'resolutionBreached',
    'score',
  ],
  // Сводка пилота (план M9, решение 13): код показателя, значение, цель, выполнена ли (1, 0 или пусто).
  pilot: ['metric', 'value', 'target', 'met'],
  // Соблюдение SLA по категориям (план ST1, Б5): категория, создано, доли в срок и сроков с итогом.
  sla_categories: ['category', 'created', 'firstResponsePercent', 'resolutionPercent', 'slaPercent', 'slaDecided'],
} as const satisfies Record<MetricsReport, readonly string[]>;

const flag = (value: boolean): number => (value ? 1 : 0);

/**
 * Выгрузка показателей (FR-MET-04, решение 16): срез по организациям или модулям, низкие оценки, обращения периода
 * по строке на обращение. Права как у среза (решение 14), не больше 20 выгрузок в час на сотрудника, каждая
 * записывается в журнал аудита. В строках обращений нет темы, описания и переписки. Строк не больше CSV_MAX_ROWS.
 */
export async function exportMetrics(
  ctx: StaffContext,
  input: unknown,
  now: Date = new Date(),
): Promise<MetricsExport> {
  const out = await openMetricsExport(ctx, input, { now });
  const rows: CsvValue[][] = [];
  for await (const batch of out.batches()) rows.push(...batch);
  return {
    report: out.report,
    period: out.period,
    columns: out.columns,
    rows,
    truncated: out.truncated,
  };
}

/**
 * Выгрузка показателей пачками (HDT2, М23): права, предел и журнал до первой строки, как у exportMetrics. Обращения
 * периода (до 50 тысяч строк) читаются пачками по ключу; остальные отчёты малы и идут одной пачкой. batchSize задают
 * только тесты.
 */
export async function openMetricsExport(
  ctx: StaffContext,
  input: unknown,
  opts: { now?: Date; batchSize?: number } = {},
): Promise<MetricsExportStream> {
  const now = opts.now ?? new Date();
  if (!canSeeBreakdown(ctx) && !canSeePilot(ctx))
    throw new HdtError('forbidden');
  const data = parseInput(exportInput, input ?? {});
  // Сводку пилота выгружают только те, кто её видит: care и администратор (решение 13 плана M9).
  if (data.report === 'pilot' ? !canSeePilot(ctx) : !canSeeBreakdown(ctx))
    throw new HdtError('forbidden');
  const { period, config } = await resolvePeriod(ctx, data, now);
  const limit = await consumeRateLimit(
    rateKey('metrics-export:user', ctx.actor.userId),
    RATE_RULES.metricsExportPerUser,
    now,
  );
  if (!limit.allowed)
    throw new HdtError('rate_limited', { retryAfterSec: limit.retryAfterSec });
  const range: Range = {
    from: period.from,
    to: period.to,
    line: metricsLineOf(ctx, data),
    orgId: data.org,
  };
  const zone = config.calendar.timeZone;
  let rows: CsvValue[][] = [];
  let truncated = false;
  let batches: (() => AsyncGenerator<CsvValue[][]>) | null = null;
  // Строк в файле для журнала: у обращений периода известно до чтения пачек.
  let rowCount: number | null = null;
  if (data.report === 'pilot') {
    const summary = await pilotSummary(ctx, data, now);
    rows = summary.rows.map((row) => [
      row.key,
      decimal(row.value),
      decimal(row.target),
      row.met === null ? null : flag(row.met),
    ]);
  } else if (data.report === 'orgs' || data.report === 'modules') {
    const found = await breakdownItems(
      ctx,
      range,
      data.report === 'orgs' ? 'org' : 'module',
      now,
      CSV_MAX_ROWS,
      data.locale ?? 'ru',
    );
    truncated = found.hasMore;
    rows = found.items.map((item) => [
      item.name ?? '',
      item.created,
      item.resolved,
      decimal(item.firstResponsePercent),
      decimal(item.resolutionPercent),
      item.csatCount,
      decimal(item.csatAverage),
    ]);
  } else if (data.report === 'sla_categories') {
    const found = await slaCategoryItems(ctx, range, now);
    truncated = found.capped;
    rows = [...found.items, found.total].map((row, i, all) => [
      i === all.length - 1 ? 'total' : (row.category ?? 'none'),
      row.created,
      decimal(percent(row.firstResponse.ok, row.firstResponse.total)),
      decimal(percent(row.resolution.ok, row.resolution.total)),
      decimal(row.percent),
      row.decided,
    ]);
  } else if (data.report === 'low_ratings') {
    const { low, orgs } = await withActor(ctx.actor, async (tx) => {
      const found = await lowRatingsTx(tx, range, CSV_MAX_ROWS + 1);
      return {
        low: found,
        orgs: await orgNames(
          tx,
          found.map((row) => row.orgId),
        ),
      };
    });
    truncated = low.length > CSV_MAX_ROWS;
    const people = await namesOf(
      ctx.actor,
      low
        .flatMap((row) => [row.assigneeId, row.reviewedBy])
        .filter((id): id is string => id !== null),
    );
    rows = low
      .slice(0, CSV_MAX_ROWS)
      .map((row) => [
        `SUP-${row.number}`,
        localMinute(row.createdOn, zone),
        orgs.get(row.orgId) ?? '',
        row.assigneeId ? (people.get(row.assigneeId) ?? '') : '',
        row.score,
        row.reason ?? '',
        row.comment ?? '',
        row.reviewNote ?? '',
        row.reviewedBy ? (people.get(row.reviewedBy) ?? '') : '',
        localMinute(row.reviewedOn, zone),
      ]);
  } else {
    const found = await withActor(ctx.actor, (tx) =>
      requestCountUpToTx(tx, range, CSV_MAX_ROWS + 1),
    );
    truncated = found > CSV_MAX_ROWS;
    const total = Math.min(found, CSV_MAX_ROWS);
    const batchSize = Math.max(1, opts.batchSize ?? EXPORT_BATCH_ROWS);
    const line = (
      row: RequestRow,
      orgs: Map<string, string>,
      modules: Map<string, string>,
    ): CsvValue[] => [
      `SUP-${row.number}`,
      localMinute(row.createdOn, zone),
      orgs.get(row.orgId) ?? '',
      row.moduleId ? (modules.get(row.moduleId) ?? '') : '',
      row.type,
      row.priority,
      row.source,
      row.status,
      row.firstRespondedOn
        ? workingMinutesBetween(
            row.createdOn,
            row.firstRespondedOn,
            calendarOf(config, row.priority),
          )
        : null,
      // Время решения только у решённых: открытое заново и дубль его не имеют (как в сводке).
      row.resolvedOn &&
      !row.merged &&
      (row.status === 'resolved' || row.status === 'closed')
        ? resolutionMinutes({ ...row, resolvedOn: row.resolvedOn }, config)
        : null,
      flag(row.firstResponseBreached),
      flag(row.resolutionBreached),
      row.score,
    ];
    rowCount = total;
    batches = async function* () {
      let left = total;
      let after: { createdKey: string; ticketId: string } | undefined;
      while (left > 0) {
        const take = Math.min(batchSize, left);
        const { found: page, orgs, modules } = await withActor(
          ctx.actor,
          async (tx) => {
            const requests = await requestRowsTx(tx, range, take, now, after);
            return {
              found: requests,
              orgs: await orgNames(
                tx,
                requests.map((row) => row.orgId),
              ),
              modules: await moduleCodesTx(
                tx,
                requests.flatMap((row) => (row.moduleId ? [row.moduleId] : [])),
              ),
            };
          },
        );
        if (page.length === 0) return;
        left -= page.length;
        yield page.map((row) => line(row, orgs, modules));
        if (page.length < take) return;
        const last = page.at(-1)!;
        after = { createdKey: last.createdKey, ticketId: last.ticketId };
      }
    };
  }
  await auditAsStaff(ctx.actor, {
    action: 'metrics.exported',
    objectType: 'metrics',
    diff: {
      report: data.report,
      from: period.fromDay,
      to: period.toDay,
      rows: rowCount ?? rows.length,
      truncated,
      ...(data.org ? { org: data.org } : {}),
    },
  });
  const ready = rows;
  return {
    report: data.report,
    period,
    columns: EXPORT_COLUMNS[data.report],
    truncated,
    batches:
      batches ??
      async function* () {
        if (ready.length > 0) yield ready;
      },
  };
}

/** Названия организаций по идентификаторам, пачками: в выгрузке обращений организаций могут быть тысячи. */
async function orgNames(
  tx: Parameters<typeof orgFactsTx>[0],
  orgIds: readonly string[],
): Promise<Map<string, string>> {
  const ids = [...new Set(orgIds)];
  const names = new Map<string, string>();
  for (let start = 0; start < ids.length; start += 5000)
    for (const [orgId, org] of await orgFactsTx(
      tx,
      ids.slice(start, start + 5000),
    ))
      names.set(orgId, org.name);
  return names;
}

/** Имя файла выгрузки: только латиница, цифры и дефис. channels: отчёт "Каналы" модуля каналов (веха C7). */
export function exportFileName(
  report: MetricsReport | 'channels' | 'nps' | 'staff',
  period: Period,
): string {
  return `smartup-hub-${report.replace('_', '-')}-${period.fromDay}-${period.toDay}.csv`;
}
