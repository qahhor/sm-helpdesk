import 'server-only';
import { withActor } from '@/db/with-actor';
import type { StaffContext } from '@/modules/hdu/api';
import { type Range } from '../../core/metrics';
import { channelMessageCountersTx, channelRespondedRowsTx, channelTicketCountersTx, type GroupTicketSql } from '../../core/metrics-channels';
import { liveSlaMinutes } from '../../core/sla';
import {
  average,
  CHANNEL_REPORT_ROWS,
  type ChannelReportKey,
  channelReportKey,
  percent,
  type Period,
} from '../../metrics-util';
import { workingMinutesBetween } from '../../sla';
import {
  METRICS_ROW_CAP,
  type Share,
  calendarOf,
  requireStaff,
  resolvePeriod,
  share,
} from './shared';

// Показатели поддержки, модуль hdt, слой api (план M8, задача 9; разбиение по темам: план HDT1, К9). Внешний
// вход прежний: api/metrics.ts. Права проверяются здесь, кеша нет: каждый показ считает заново.
// Отчёт "Каналы": обращения и сообщения по каналам.

// --- Отчёт "Каналы": обращения и сообщения (веха C7, CH-19; план C7, решение 14; решение 0275) ---

export type ChannelStatRow = {
  channel: ChannelReportKey;
  /** Сообщения клиента в периоде и описания обращений канала, созданных в периоде (первое сообщение клиента). */
  messagesIn: number;
  /** Публичные сообщения сотрудников, AI-помощника и системы в периоде. */
  messagesOut: number;
  /** Обращения канала, созданные в периоде. */
  tickets: number;
  aiResolved: number;
  /** Доля решённых AI-помощником среди обращений канала. */
  aiResolvedPercent: number | null;
  /** Первый ответ в срок: тот же расчёт, что у сводки. У живого чата срок в рабочее время liveSlaMinutes. */
  firstResponse: Share;
  /** Среднее время первого ответа в рабочих минутах и число обращений, по которым оно посчитано. */
  firstResponseMinutes: number | null;
  firstResponseCount: number;
};
export type ChannelTicketStats = {
  period: Period;
  timeZone: string;
  rows: ChannelStatRow[];
  /** Перезвон в срок по обращениям пропущенных звонков периода (CH-48). */
  callback: Share;
  /** Срок первого ответа живого чата в рабочих минутах (настройка, ТЗ 19.18). */
  liveSlaMinutes: number;
  /** Время первого ответа посчитано по первым METRICS_ROW_CAP обращениям периода: обращений больше. */
  capped: boolean;
};

/** Период показателей из параметров адреса для отчёта другого модуля (отчёт "Каналы"): тот же разбор и тот же предел 366 дней. */
export async function metricsPeriod(
  ctx: StaffContext,
  input: unknown,
  now: Date = new Date(),
): Promise<Period> {
  requireStaff(ctx);
  return (await resolvePeriod(ctx, input, now)).period;
}

/** Источники, у которых описание обращения пишет клиент: оно считается его первым сообщением. У звонка описание пишет сотрудник. */
const DESCRIBED_BY_CLIENT = new Set<ChannelReportKey>(
  CHANNEL_REPORT_ROWS.filter((channel) => channel !== 'phone'),
);

/**
 * Обращения и сообщения по каналам за период (CH-19): часть отчёта "Каналы", которую считает модуль обращений. Звонки
 * и расходы добавляет модуль каналов (hdh/api/usage-view.ts), он же передаёт признак группы Telegram выражением над
 * своими таблицами. Видят все сотрудники, как страницу показателей (решение 14 плана M8). Запросы за период, без кеша.
 */
export async function channelTicketStats(
  ctx: StaffContext,
  input: unknown,
  inGroup: GroupTicketSql,
  now: Date = new Date(),
): Promise<ChannelTicketStats> {
  requireStaff(ctx);
  const { period, config } = await resolvePeriod(ctx, input, now);
  const range: Range = { from: period.from, to: period.to };
  const { counted, messages, responded, live } = await withActor(
    ctx.actor,
    async (tx) => ({
      counted: await channelTicketCountersTx(tx, range, now, inGroup),
      messages: await channelMessageCountersTx(tx, range, inGroup),
      responded: await channelRespondedRowsTx(
        tx,
        range,
        METRICS_ROW_CAP + 1,
        inGroup,
      ),
      live: await liveSlaMinutes(tx),
    }),
  );
  const sum = <
    T extends { source: string; inGroup: boolean; siteChat: boolean },
  >(
    rows: readonly T[],
    channel: ChannelReportKey,
    pick: (row: T) => number,
  ) =>
    rows.reduce(
      (total, row) =>
        channelReportKey(row) === channel ? total + pick(row) : total,
      0,
    );
  const rows = CHANNEL_REPORT_ROWS.map((channel): ChannelStatRow => {
    const tickets = sum(counted, channel, (row) => row.created);
    const aiResolved = sum(counted, channel, (row) => row.aiResolved);
    const minutes = responded
      .slice(0, METRICS_ROW_CAP)
      .filter((row) => channelReportKey(row) === channel)
      .map((row) =>
        workingMinutesBetween(
          row.createdOn,
          row.firstRespondedOn,
          calendarOf(config, row.priority),
        ),
      );
    return {
      channel,
      messagesIn:
        sum(messages, channel, (row) => row.incoming) +
        (DESCRIBED_BY_CLIENT.has(channel) ? tickets : 0),
      messagesOut: sum(messages, channel, (row) => row.outgoing),
      tickets,
      aiResolved,
      aiResolvedPercent: percent(aiResolved, tickets),
      firstResponse: share(
        sum(counted, channel, (row) => row.firstResponseOk),
        sum(counted, channel, (row) => row.firstResponseTotal),
      ),
      firstResponseMinutes: average(minutes),
      firstResponseCount: minutes.length,
    };
  });
  return {
    period,
    timeZone: config.calendar.timeZone,
    rows,
    callback: share(
      sum(counted, 'phone', (row) => row.callbackOk),
      sum(counted, 'phone', (row) => row.callbackTotal),
    ),
    liveSlaMinutes: live,
    capped: responded.length > METRICS_ROW_CAP,
  };
}
