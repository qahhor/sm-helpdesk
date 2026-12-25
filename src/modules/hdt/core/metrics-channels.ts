import 'server-only';
import { and, asc, eq, gte, isNotNull, isNull, lt, type SQL, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { SERVICE_ORG_ID } from '@/modules/hdu/pref';
import { ticketMessages, tickets } from '../schema';
import { count, firstResponseDecided, inPeriod, type Range, type RespondedRow } from './metrics';
import { firstResponseBreach } from './sla';

// Модуль hdt, слой core: отчёт "Каналы". Вынесено из metrics.ts (HDT2, К21); определения периода и счётчиков
// общие, в metrics.ts.

// --- Отчёт "Каналы" (веха C7, CH-19; план C7, решение 14; решение 0275) ---
//
// Канал обращения: его источник, с двумя уточнениями. Telegram делится на личный диалог и группы по признаку inGroup:
// его передаёт модуль каналов выражением над своими таблицами (у модуля обращений таблиц диалогов нет). Чат делится на
// онлайн-чат клиента и чат на сайте: обращение посетителя сайта создаётся в служебной организации "Неопознанные", а
// после привязки к клиенту несёт отметку bound_on; онлайн-чат клиента не бывает ни тем, ни другим.
// Обращения сотрудника (staff) и заглушки (test) в отчёт не входят.

/** Выражение "обращение ведётся в группе Telegram" над колонкой идентификатора обращения. Без параметров запроса. */
export type GroupTicketSql = (ticketId: SQL) => SQL;

const REPORT_SOURCES = sql`${tickets.source} not in ('staff', 'test')`;
// Выражения стоят в списке выборки, группировка идёт по номеру колонки: параметр в выражении ей не мешает.
const SITE_CHAT = sql<boolean>`(${tickets.source} = 'chat' and (${tickets.orgId} = ${SERVICE_ORG_ID}::uuid or ${tickets.boundOn} is not null))`;
// Колонка обращения названа полным именем: выражение модуля каналов это вложенный запрос со своей колонкой ticket_id.
const groupOf = (inGroup: GroupTicketSql) =>
  sql<boolean>`(${tickets.source} = 'telegram' and ${inGroup(sql`hdt_tickets.ticket_id`)})`;

export type ChannelCut = {
  source: string;
  inGroup: boolean;
  siteChat: boolean;
};
export type ChannelTicketCounters = ChannelCut & {
  created: number;
  aiResolved: number;
  firstResponseTotal: number;
  firstResponseOk: number;
  /** Обращения по пропущенному звонку с известным исходом срока перезвона и из них без нарушения (CH-48). */
  callbackTotal: number;
  callbackOk: number;
};

/** Обращения периода по каналам одним просмотром по индексу даты создания (hdt_tickets_i25). */
export function channelTicketCountersTx(
  tx: Tx,
  range: Range,
  now: Date,
  inGroup: GroupTicketSql,
): Promise<ChannelTicketCounters[]> {
  const decided = firstResponseDecided(now);
  return tx
    .select({
      source: sql<string>`${tickets.source}`,
      inGroup: groupOf(inGroup),
      siteChat: SITE_CHAT,
      created: count(),
      aiResolved: count(sql`${tickets.aiState} = 'resolved_by_ai'`),
      firstResponseTotal: count(decided),
      firstResponseOk: count(
        sql`${decided} and ${firstResponseBreach(now)} is null`,
      ),
      callbackTotal: count(
        sql`${decided} and ${tickets.callbackSlaOn} is not null`,
      ),
      callbackOk: count(
        sql`${decided} and ${tickets.callbackSlaOn} is not null and ${firstResponseBreach(now)} is null`,
      ),
    })
    .from(tickets)
    .where(and(inPeriod(range), REPORT_SOURCES))
    .groupBy(sql`1, 2, 3`);
}

export type ChannelMessageCounters = ChannelCut & {
  incoming: number;
  outgoing: number;
};

/**
 * Публичные сообщения, написанные в периоде, по каналу своего обращения (когда бы оно ни было создано): входящие от
 * клиента, исходящие от сотрудника, AI-помощника и системы. Внутренние заметки не считаются. Запрос идёт по индексу
 * даты создания сообщения (hdt_ticket_messages_i5, миграция 0287), текст сообщений не читается.
 */
export function channelMessageCountersTx(
  tx: Tx,
  range: Range,
  inGroup: GroupTicketSql,
): Promise<ChannelMessageCounters[]> {
  return tx
    .select({
      source: sql<string>`${tickets.source}`,
      inGroup: groupOf(inGroup),
      siteChat: SITE_CHAT,
      incoming: count(sql`${ticketMessages.authorType} = 'client'`),
      outgoing: count(sql`${ticketMessages.authorType} <> 'client'`),
    })
    .from(ticketMessages)
    .innerJoin(tickets, eq(tickets.ticketId, ticketMessages.ticketId))
    .where(
      and(
        gte(ticketMessages.createdOn, range.from),
        lt(ticketMessages.createdOn, range.to),
        eq(ticketMessages.isInternal, false),
        REPORT_SOURCES,
      ),
    )
    .groupBy(sql`1, 2, 3`);
}

export type ChannelRespondedRow = ChannelCut & RespondedRow;

/** Обращения периода с первым ответом и их канал: время первого ответа по каналам. Не больше limit строк, старые первыми. */
export async function channelRespondedRowsTx(
  tx: Tx,
  range: Range,
  limit: number,
  inGroup: GroupTicketSql,
): Promise<ChannelRespondedRow[]> {
  const rows = await tx
    .select({
      source: sql<string>`${tickets.source}`,
      inGroup: groupOf(inGroup),
      siteChat: SITE_CHAT,
      createdOn: tickets.createdOn,
      firstRespondedOn: tickets.firstRespondedOn,
      priority: tickets.priority,
    })
    .from(tickets)
    .where(
      and(
        inPeriod(range),
        REPORT_SOURCES,
        isNotNull(tickets.firstRespondedOn),
        isNull(tickets.mergedIntoId),
      ),
    )
    .orderBy(asc(tickets.createdOn))
    .limit(limit);
  return rows.flatMap((row) =>
    row.firstRespondedOn
      ? [{ ...row, firstRespondedOn: row.firstRespondedOn }]
      : [],
  );
}
