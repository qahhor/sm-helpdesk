import 'server-only';
import { sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { TIMELINE_MAX, TIMELINE_PAGE } from '../pref';
import { ticketEvents, ticketMessages } from '../schema';

// Модуль hdt, слой core: окно истории обращения (аудит 23.11.2026, находка P11; план W2, задача 6).
// Страница обращения читает последние записи истории, а не всю переписку: сообщения и события вместе, по времени.
// Окно задаётся числом последних записей: 50, по ссылке "Показать раньше" 100, 150 и так далее. Число, а не отметка
// времени: у записей с одинаковым временем нет границы, на которой запись можно потерять или показать дважды.

/** Сколько последних записей показать: кратно странице, от 50 до 1000. Негодное значение: 50. */
export function timelineLimit(raw: unknown): number {
  const wanted = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : Number.NaN;
  if (!Number.isFinite(wanted) || wanted <= TIMELINE_PAGE) return TIMELINE_PAGE;
  return Math.min(TIMELINE_MAX, Math.ceil(wanted / TIMELINE_PAGE) * TIMELINE_PAGE);
}

export type TimelineWindow = {
  messageIds: string[];
  eventIds: string[];
  /** Место записи в истории от старых к новым: ключ "m:<id>" или "e:<id>". */
  order: Map<string, number>;
  hasEarlier: boolean;
  /** Точная граница показанных записей. Дополнительный запрос latestOn может уже увидеть новый ответ. */
  lastShownIso: string | null;
  /** Время самой новой записи всей истории, а не окна: по нему страница узнаёт об изменениях (FR-AG-12). */
  latestOn: Date | null;
};

/** Сначала ограничиваем ключи. При равном времени сообщение раньше события, затем порядок по идентификатору. */
function historyKeys(ticketId: string, limit: number, skipCreated: boolean) {
  const events = skipCreated ? sql`and kind <> 'created'` : sql``;
  return sql`
      select rank, id, created_on from (
        select 0 as rank, message_id as id, created_on from hdt_ticket_messages where ticket_id = ${ticketId}::uuid
        union all
        select 1 as rank, event_id as id, created_on from hdt_ticket_events where ticket_id = ${ticketId}::uuid ${events}
      ) as history
      order by created_on desc, rank desc, id desc
      limit ${limit + 1}`;
}

function latestHistoryOn(ticketId: string) {
  return sql`greatest(
        (select max(created_on) from hdt_ticket_messages where ticket_id = ${ticketId}::uuid),
        (select max(created_on) from hdt_ticket_events where ticket_id = ${ticketId}::uuid)
      )`;
}

/** Последние limit записей истории под политиками актора. Клиенту не видны внутренние записи. */
export async function timelineWindowTx(tx: Tx, ticketId: string, limit: number, opts: { skipCreated?: boolean } = {}): Promise<TimelineWindow> {
  const rows = (
    await tx.execute<{ rank: number; id: string; at: string }>(sql`
      select rank, id, to_char(created_on at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at
        from (${historyKeys(ticketId, limit, !!opts.skipCreated)}) page
       order by created_on desc, rank desc, id desc`)
  ).rows;
  const latest = (await tx.execute<{ at: Date | string | null }>(sql`select ${latestHistoryOn(ticketId)} as at`)).rows[0]?.at;
  const shown = rows.slice(0, limit).reverse();
  const key = (row: { rank: number; id: string }) => `${Number(row.rank) === 0 ? 'm' : 'e'}:${row.id}`;
  return {
    messageIds: shown.filter((row) => Number(row.rank) === 0).map((row) => row.id),
    eventIds: shown.filter((row) => Number(row.rank) === 1).map((row) => row.id),
    order: new Map(shown.map((row, index) => [key(row), index])),
    hasEarlier: rows.length > limit,
    lastShownIso: shown.at(-1)?.at ?? null,
    latestOn: latest ? new Date(latest) : null,
  };
}

/**
 * Окно сотрудника одним запросом. Лишний ключ нужен для hasEarlier, тексты и поля событий присоединяем
 * только к показанным ключам. Время всей истории включает «создано», даже когда в окне нет записей.
 */
export async function agentTimelineTx(tx: Tx, ticketId: string, limit: number) {
  // При READ COMMITTED между чтением обращения и окна клиент может ответить из другого канала.
  // Канал, записка и режимы относятся к той же версии, что окно. Они нужны и за его пределами.
  // Длинные данные возвращаем только с последней записью либо с единственной строкой пустого окна.
  const newest = sql`coalesce(page.pos, 1) = 1`;
  const rows = await tx.select({
    latestOn: sql`recent.latest_on`.mapWith(ticketEvents.createdOn),
    lastClientSource: sql<string | null>`(select m.source from hdt_ticket_messages m
      where m.ticket_id = ${ticketId} and m.author_type = 'client'
      order by m.created_on desc, m.message_id desc limit 1)`,
    memo: sql<{ body: string; at: string } | null>`case when ${newest} then (
      select json_build_object('body', m.body, 'at', m.created_on) from hdt_ticket_messages m
        where m.ticket_id = ${ticketId} and m.author_type = 'agent' and m.agent_note_kind = 'handoff_memo'
        order by m.created_on desc, m.message_id desc limit 1) end`,
    modes: sql<{ at: string; payload: Record<string, unknown> | null }[] | null>`case when ${newest} then (
      select json_agg(json_build_object('at', e.created_on, 'payload', e.payload) order by e.created_on, e.event_id)
        from (select created_on, event_id, payload from hdt_ticket_events where ticket_id = ${ticketId}
          and kind = 'mode' order by created_on, event_id limit 500) e) end`,
    hasEarlier: sql<boolean>`coalesce(page.has_earlier, false)`,
    message: {
      messageId: ticketMessages.messageId,
      authorId: ticketMessages.authorId,
      authorType: ticketMessages.authorType,
      body: ticketMessages.body,
      isInternal: ticketMessages.isInternal,
      createdOn: ticketMessages.createdOn,
      isAuto: ticketMessages.isAuto,
      agentNoteKind: ticketMessages.agentNoteKind,
      source: ticketMessages.source,
      aiKind: sql<string | null>`${ticketMessages.aiPayload} ->> 'kind'`,
    },
    event: {
      eventId: ticketEvents.eventId,
      kind: ticketEvents.kind,
      actorType: ticketEvents.actorType,
      actorId: ticketEvents.actorId,
      payload: ticketEvents.payload,
      isInternal: ticketEvents.isInternal,
      createdOn: ticketEvents.createdOn,
    },
  })
    .from(sql`(select ${latestHistoryOn(ticketId)} as latest_on) recent
      left join (
        select rank, id, created_on, count(*) over () > ${limit} as has_earlier,
               row_number() over (order by created_on desc, rank desc, id desc) as pos
          from (${historyKeys(ticketId, limit, true)}) keys
         order by created_on desc, rank desc, id desc limit ${limit}
      ) page on true`)
    .leftJoin(ticketMessages, sql`page.rank = 0 and ${ticketMessages.messageId} = page.id`)
    .leftJoin(ticketEvents, sql`page.rank = 1 and ${ticketEvents.eventId} = page.id`)
    .orderBy(sql`page.created_on, page.rank, page.id`);
  const order = new Map<string, number>();
  for (const [index, row] of rows.entries()) {
    if (row.message) order.set(`m:${row.message.messageId}`, index);
    if (row.event) order.set(`e:${row.event.eventId}`, index);
  }
  const last = rows.at(-1);
  const modeOf = (value: unknown) => (value === 'live' ? 'live' : 'async') as 'async' | 'live';
  return {
    lastClientSource: last?.lastClientSource ?? null,
    agentMemo: last?.memo ? { body: last.memo.body, createdOn: new Date(last.memo.at) } : null,
    modeChanges: (last?.modes ?? []).map(r => ({ at: new Date(r.at), from: modeOf(r.payload?.from), to: modeOf(r.payload?.to) })),
    messages: rows.flatMap(row => row.message ?? []),
    events: rows.flatMap(row => row.event ?? []),
    window: { order, hasEarlier: rows[0]?.hasEarlier ?? false, latestOn: rows[0]?.latestOn ?? null },
  };
}
