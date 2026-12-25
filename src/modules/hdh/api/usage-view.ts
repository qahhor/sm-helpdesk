import 'server-only';
import * as z from 'zod';
import { withActor } from '@/db/with-actor';
import { consumeRateLimit, rateKey, type StaffContext, writeAudit } from '@/modules/hdc/api';
import { RATE_RULES } from '@/modules/hdt/api/rate-rules';
import { canSeeBreakdown, type ChannelStatRow, type ChannelTicketStats, channelTicketStats, type CsvValue, decimal, metricsPeriod } from '@/modules/hdt/api/metrics';
import { noProtoKeys } from '@/lib/no-proto';
import { type CallCounters, callCountersTx, groupTicketSql, type TranscriptQualityRow, transcriptQualityTx, usageTotalsTx } from '../core/channel-metrics';
import { HdhError } from '../error';

// Модуль hdh, слой api: отчёт "Каналы" раздела показателей (веха C7, CH-19; план C7, решение 14; решение 0275).
// Обращения и сообщения по каналам считает модуль обращений (hdt channelTicketStats), звонки и расходы этот модуль:
// слой каналов стоит над слоем обращений, обратной зависимости нет. Отчёт видят все сотрудники, как страницу
// показателей; расходы только администратор (ТЗ 19.13: channel_usage читает admin; решение 0272): остальным поле не
// приходит в ответе вовсе. Числа считаются запросами за период при каждом показе, без кеша и таблиц накопления.

export { isHdhError } from '../error';

/** Код отчёта в адресе выгрузки и в журнале аудита. */
export const CHANNELS_REPORT = 'channels';

export type ChannelCosts = {
  /** Первый и последний месяц учёта, 'ГГГГ-ММ': расходы ведутся по месяцам, месяц периода входит целиком. */
  fromMonth: string;
  toMonth: string;
  /** Платные сообщения WhatsApp и оценка расходов в долларах: точная строка с четырьмя знаками и округлённая до центов. */
  whatsapp: { messages: number; amountUsd: string; amountShort: string };
  /** Секунды расшифровки за те же месяцы, без суммы. */
  transcriptionSeconds: number;
};

export type ChannelReport = Omit<ChannelTicketStats, 'callback'> & {
  /** Звонки, начатые в периоде, и перезвон в срок по обращениям пропущенных звонков. */
  calls: CallCounters & { callback: ChannelTicketStats['callback'] };
  /** В периоде нет ни сообщений, ни обращений, ни звонков. */
  empty: boolean;
  /** Только у администратора. У остальных сотрудников поля нет. */
  costs?: ChannelCosts;
  /** Отметки качества машинной расшифровки за период по сервису и языку (VC1-2). */
  transcriptQuality: TranscriptQualityRow[];
};

/** Расходы каналов видит только администратор портала (ТЗ 19.13; решение 0272). */
export function canSeeChannelCosts(ctx: StaffContext): boolean {
  return ctx?.actor?.type === 'staff' && ctx.actor.staffRole === 'admin';
}

const periodInput = z.object({ period: noProtoKeys(z.unknown()).optional(), from: noProtoKeys(z.unknown()).optional(), to: noProtoKeys(z.unknown()).optional() });

function parse(input: unknown): z.infer<typeof periodInput> {
  const parsed = periodInput.safeParse(input ?? {});
  if (!parsed.success) throw new HdhError('invalid_input');
  return parsed.data;
}

function requireStaff(ctx: StaffContext): void {
  const actor = ctx?.actor as { type?: string } | undefined;
  if (actor?.type !== 'staff') throw new HdhError('forbidden');
}

/**
 * Отчёт "Каналы" за период: по каждому каналу сообщения, обращения, доля решённых AI-помощником и первый ответ;
 * звонки; расходы платного канала (WhatsApp) только администратору. Период и его предел общие с показателями.
 */
export async function getChannelReport(ctx: StaffContext, input: unknown, now: Date = new Date()): Promise<ChannelReport> {
  requireStaff(ctx);
  const { callback, ...stats } = await channelTicketStats(ctx, parse(input), groupTicketSql, now);
  const range = { from: stats.period.from, to: stats.period.to };
  const fromMonth = stats.period.fromDay.slice(0, 7);
  const toMonth = stats.period.toDay.slice(0, 7);
  const admin = canSeeChannelCosts(ctx);
  const { calls, usage, transcriptQuality } = await withActor(ctx.actor, async (tx) => ({
    calls: await callCountersTx(tx, range),
    transcriptQuality: await transcriptQualityTx(tx, range),
    // Не администратору расходы не запрашиваются вовсе (и политика таблицы строк ему не отдаёт).
    usage: admin ? await usageTotalsTx(tx, fromMonth, toMonth) : null,
  }));
  const empty = calls.total === 0 && stats.rows.every((row) => row.tickets === 0 && row.messagesIn === 0 && row.messagesOut === 0);
  return {
    ...stats,
    calls: { ...calls, callback },
    empty,
    transcriptQuality,
    ...(usage
      ? { costs: { fromMonth, toMonth, whatsapp: { messages: usage.messages, amountUsd: usage.amountUsd, amountShort: usage.amountShort }, transcriptionSeconds: usage.transcriptionSeconds } }
      : {}),
  };
}

/** Колонки выгрузки: заголовки на языке сотрудника подставляет обработчик адреса. Расходы только у администратора. */
export const CHANNEL_EXPORT_COLUMNS = {
  // tickets: обращения канала, созданные в периоде; свой заголовок "Обращения" (проверка C7, И12).
  base: ['channel', 'messagesIn', 'messagesOut', 'tickets', 'aiResolvedPercent', 'firstResponsePercent', 'firstResponseAverage'],
  costs: ['paidMessages', 'costUsd'],
} as const;

export type ChannelExport = {
  report: typeof CHANNELS_REPORT;
  period: ChannelReport['period'];
  columns: readonly string[];
  /** Первая ячейка строки: код канала, название подставляет обработчик адреса. */
  rows: CsvValue[][];
  truncated: false;
};

const baseCells = (row: ChannelStatRow): CsvValue[] => [
  row.channel,
  row.messagesIn,
  row.messagesOut,
  row.tickets,
  decimal(row.aiResolvedPercent),
  decimal(row.firstResponse.percent),
  decimal(row.firstResponseMinutes),
];

/**
 * Выгрузка отчёта "Каналы" в CSV общим механизмом показателей: права как у остальных выгрузок (Customer Care, продукт,
 * администратор, руководители линий), общий предел 20 выгрузок в час на сотрудника, запись metrics.exported в журнале
 * аудита. Колонки расходов есть только в файле администратора.
 */
export async function exportChannelReport(ctx: StaffContext, input: unknown, now: Date = new Date()): Promise<ChannelExport> {
  requireStaff(ctx);
  if (!canSeeBreakdown(ctx)) throw new HdhError('forbidden');
  const data = parse(input);
  // Период проверяется до списания попытки: негодный период её не тратит (как у остальных выгрузок показателей).
  await metricsPeriod(ctx, data, now);
  const limit = await consumeRateLimit(rateKey('metrics-export:user', ctx.actor.userId), RATE_RULES.metricsExportPerUser, now);
  if (!limit.allowed) throw new HdhError('rate_limited');
  const report = await getChannelReport(ctx, data, now);
  const costs = report.costs;
  const rows = report.rows.map((row) => [
    ...baseCells(row),
    // Расходы только у платного канала; десятичная запятая, как у остальных чисел файла.
    ...(costs ? (row.channel === 'whatsapp' ? [costs.whatsapp.messages, costs.whatsapp.amountUsd.replace('.', ',')] : ['', '']) : []),
  ]);
  const { period } = report;
  await withActor(ctx.actor, (tx) =>
    writeAudit(tx, { action: 'metrics.exported', objectType: 'metrics', diff: { report: CHANNELS_REPORT, from: period.fromDay, to: period.toDay, rows: rows.length, truncated: false } }),
  );
  return { report: CHANNELS_REPORT, period, columns: costs ? [...CHANNEL_EXPORT_COLUMNS.base, ...CHANNEL_EXPORT_COLUMNS.costs] : CHANNEL_EXPORT_COLUMNS.base, rows, truncated: false };
}
