import 'server-only';
import { and, eq, gte, isNotNull, lt, lte, ne, type SQL, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { calls, callTranscripts, channelAccounts, channelUsage } from '../schema';

// Модуль hdh, слой core: запросы отчёта "Каналы" над таблицами каналов (веха C7, CH-19; план C7, решение 14; решение
// 0275). Звонки и расходы за период и признак "обращение ведётся в группе Telegram" для модуля обращений. Без кеша и
// таблиц накопления: каждый показ считает заново.

/** Категория учёта секунд расшифровки в hdh_channel_usage (план C7, миграция 0285): в расходы WhatsApp не входит. */
export const TRANSCRIPTION_CATEGORY = 'transcription';

/**
 * Обращение ведётся в группе Telegram: у него есть связь с диалогом вида group (уникальный индекс связи по обращению
 * и диалогу). Таблицы названы короткими именами: выражение встраивается в запрос модуля обращений, где своя колонка
 * ticket_id. Параметров запроса в выражении нет.
 */
export function groupTicketSql(ticketId: SQL): SQL {
  return sql`exists (select 1 from hdh_ticket_links l inner join hdh_threads th on th.thread_id = l.thread_id where l.ticket_id = ${ticketId} and th.kind = 'group')`;
}

export type CallCounters = { total: number; incoming: number; outgoing: number; missed: number };

/** Звонки, начатые в периоде, по индексу даты начала (hdh_calls_i1). Пропущенный: входящий с состоянием missed. */
export async function callCountersTx(tx: Tx, range: { from: Date; to: Date }): Promise<CallCounters> {
  const [row] = await tx
    .select({
      total: sql<number>`count(*)::int`,
      incoming: sql<number>`(count(*) filter (where ${calls.direction} = 'in'))::int`,
      outgoing: sql<number>`(count(*) filter (where ${calls.direction} = 'out'))::int`,
      missed: sql<number>`(count(*) filter (where ${calls.direction} = 'in' and ${calls.status} = 'missed'))::int`,
    })
    .from(calls)
    .where(and(gte(calls.startedOn, range.from), lt(calls.startedOn, range.to)));
  return row ?? { total: 0, incoming: 0, outgoing: 0, missed: 0 };
}

export type UsageTotals = { messages: number; amountUsd: string; amountShort: string; transcriptionSeconds: number };

/**
 * Расходы WhatsApp за месяцы с fromMonth по toMonth включительно ('ГГГГ-ММ'): число платных сообщений и сумма оценки.
 * Сумму складывает и округляет база в numeric: в коде она остаётся строкой, без чисел с плавающей точкой. Секунды
 * расшифровки идут отдельным числом без суммы. Строки читает только администратор и система (политика таблицы).
 */
export async function usageTotalsTx(tx: Tx, fromMonth: string, toMonth: string): Promise<UsageTotals> {
  const months = and(gte(channelUsage.month, `${fromMonth}-01`), lte(channelUsage.month, `${toMonth}-01`));
  const [paid] = await tx
    .select({
      messages: sql<number>`coalesce(sum(${channelUsage.count}), 0)::int`,
      amountUsd: sql<string>`coalesce(sum(${channelUsage.estCost}), 0)::numeric(14, 4)::text`,
      amountShort: sql<string>`round(coalesce(sum(${channelUsage.estCost}), 0), 2)::numeric(14, 2)::text`,
    })
    .from(channelUsage)
    .innerJoin(channelAccounts, eq(channelAccounts.accountId, channelUsage.accountId))
    .where(and(months, eq(channelAccounts.kind, 'whatsapp_number'), ne(channelUsage.category, TRANSCRIPTION_CATEGORY)));
  const [speech] = await tx
    .select({ seconds: sql<number>`coalesce(sum(${channelUsage.count}), 0)::int` })
    .from(channelUsage)
    .where(and(months, eq(channelUsage.category, TRANSCRIPTION_CATEGORY)));
  return { messages: paid?.messages ?? 0, amountUsd: paid?.amountUsd ?? '0.0000', amountShort: paid?.amountShort ?? '0.00', transcriptionSeconds: speech?.seconds ?? 0 };
}

export type TranscriptQualityRow = { provider: string; language: string | null; good: number; poor: number };

/**
 * Отметки качества расшифровок за период (VC1-2, решение 0442): по сервису и языку, сколько "Верно" и "Есть ошибки".
 * Отметка считается в периоде, когда поставлена. Только числа: ни текста, ни источника.
 */
export async function transcriptQualityTx(tx: Tx, range: { from: Date; to: Date }): Promise<TranscriptQualityRow[]> {
  return tx
    .select({
      provider: callTranscripts.provider,
      language: callTranscripts.language,
      good: sql<number>`(count(*) filter (where ${callTranscripts.quality} = 'good'))::int`,
      poor: sql<number>`(count(*) filter (where ${callTranscripts.quality} = 'poor'))::int`,
    })
    .from(callTranscripts)
    .where(and(isNotNull(callTranscripts.quality), gte(callTranscripts.qualityOn, range.from), lt(callTranscripts.qualityOn, range.to)))
    .groupBy(callTranscripts.provider, callTranscripts.language)
    .orderBy(callTranscripts.provider, callTranscripts.language)
    .limit(50);
}
