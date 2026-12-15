import "server-only";
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  type SQL,
  sql,
} from "drizzle-orm";
import type { Tx } from "@/db/client";
import { type StaffActor, withActor } from "@/db/with-actor";
import { type AuditEntry, writeAudit } from "@/modules/hdc/api";
import { SERVICE_ORG_ID } from "@/modules/hdu/pref";
import { HdtError } from "../error";
import type { AdditiveCounters, Counters, LineEvent } from "../metrics-util";
import { helpLinkNumbers } from "../knowledge-share";
import { SETTLED_STATUSES } from "../pref";
import { ticketEvents, ticketMessages, tickets } from "../schema";

// Модуль hdt, слой core: запросы показателей (FR-MET-01, 03, 04, 07, 10, FR-LINE-08; план M8, задача 9, решение 15;
// каналы FR-MET-10: план M6, задача 8).
//
// Определение, общее для всех блоков: "обращения периода" это обращения, СОЗДАННЫЕ в периоде. Каждый блок считается
// одним запросом по индексу даты создания (hdt_tickets_i25), без таблиц накопления и без кеша. Обращение, созданное
// раньше периода и решённое в нём, в показатели периода не входит: оно учтено в периоде своего создания.
// Исключение одно: счётчик "завершено за период" (finishedTx) считает обращения, решённые или закрытые в периоде,
// когда бы они ни были созданы: FR-MET-01 просит новые и закрытые обращения.
//
// Соблюдение SLA: доля обращений периода без отметки нарушения (колонки *_breached_on, их ставит задача раз в минуту)
// среди тех, у кого исход по сроку уже известен. Первый ответ: ответ дан, либо отметка стоит, либо срок прошёл.
// Решение: обращение решено, либо отметка стоит, либо срок прошёл и не стоит на паузе. Объединённые дубли в расчёт
// сроков и в "решено" не входят: их закрывает объединение, а не работа над ними.

/**
/**
 * withoutProblems: только обращения без известной проблемы (FR-KP-13; план M5c, решение 12).
 * line: срез линии продаж (EXT1-5, решение 0348): support без обращений продаж, sales только они, нет: все обращения.
 * Линия текущая, как у среза по линиям (решение 0317). orgId: только обращения одной организации (отчёт организации,
 * план SQ1, решение 0424).
 */
export type Range = {
  from: Date;
  to: Date;
  withoutProblems?: boolean;
  line?: "support" | "sales";
  orgId?: string;
};

export const noProblem = (range: Range): SQL | undefined =>
  range.withoutProblems ? isNull(tickets.knownProblemId) : undefined;
export const ofLine = (range: Range): SQL | undefined =>
  range.line === "sales"
    ? eq(tickets.queue, "sales")
    : range.line === "support"
      ? ne(tickets.queue, "sales")
      : undefined;
export const ofOrg = (range: Range): SQL | undefined =>
  range.orgId ? eq(tickets.orgId, range.orgId) : undefined;
export const inPeriod = (range: Range): SQL =>
  and(
    gte(tickets.createdOn, range.from),
    lt(tickets.createdOn, range.to),
    noProblem(range),
    ofLine(range),
    ofOrg(range),
  ) as SQL;

/** Закрыто без решения: по просьбе клиента (withdrawn, решение 0317) или автозакрытием без ответа клиента (no_response, решение 0555). В "решено" и сроки решения не входит. */
const WITHDRAWN = sql`coalesce(${tickets.resolutionType} in ('withdrawn', 'no_response'), false)`;

/** Обращение решено: статус "Решено" или "Закрыто" с датой решения, не дубль и не снято клиентом. Открытое заново сюда не входит. */
export const RESOLVED = sql`(${tickets.status} in ('resolved', 'closed') and ${tickets.resolvedOn} is not null and ${tickets.mergedIntoId} is null and not ${WITHDRAWN})`;

const firstResponseDecided = (now: Date) =>
  sql`(${tickets.mergedIntoId} is null and (${tickets.firstRespondedOn} is not null or ${tickets.firstResponseBreachedOn} is not null or ${tickets.firstResponseDueOn} < ${now.toISOString()}::timestamptz))`;
const resolutionDecided = (now: Date) =>
  sql`(${tickets.mergedIntoId} is null and not ${WITHDRAWN} and (${RESOLVED} or ${tickets.resolutionBreachedOn} is not null or (${tickets.resolutionDueOn} < ${now.toISOString()}::timestamptz and ${tickets.slaPausedOn} is null)))`;

const count = (where?: SQL) =>
  where
    ? sql<number>`(count(*) filter (where ${where}))::int`
    : sql<number>`count(*)::int`;

/** Счётчики, общие для сводки и срезов. */
export const counters = (now: Date) => ({
  created: count(),
  resolved: count(RESOLVED),
  closed: count(
    sql`${tickets.status} = 'closed' and ${tickets.mergedIntoId} is null`,
  ),
  firstResponseTotal: count(firstResponseDecided(now)),
  firstResponseOk: count(
    sql`${firstResponseDecided(now)} and ${tickets.firstResponseBreachedOn} is null`,
  ),
  resolutionTotal: count(resolutionDecided(now)),
  resolutionOk: count(
    sql`${resolutionDecided(now)} and ${tickets.resolutionBreachedOn} is null`,
  ),
  rated: sql<number>`count(${tickets.csatScore})::int`,
  csatAverage: sql<number | null>`avg(${tickets.csatScore})::float8`,
  csatHigh: count(sql`${tickets.csatScore} >= 4`),
});

export type { Counters };

/**
 * Счётчики обращений периода по источникам одним просмотром (FR-MET-01, 03, 10): из этих строк складываются сводка,
 * источники и каналы (combineCounters). Прежде это были три просмотра одних и тех же строк периода: на 130 тысячах
 * обращений за 90 дней каждый стоил 130-200 мс (замер подготовки M9, задача 4).
 */
export function sourceCountersTx(
  tx: Tx,
  range: Range,
  now: Date,
): Promise<(AdditiveCounters & { source: string })[]> {
  const all = counters(now);
  const additive = {
    created: all.created,
    resolved: all.resolved,
    closed: all.closed,
    firstResponseTotal: all.firstResponseTotal,
    firstResponseOk: all.firstResponseOk,
    resolutionTotal: all.resolutionTotal,
    resolutionOk: all.resolutionOk,
    rated: all.rated,
    csatHigh: all.csatHigh,
  };
  return tx
    .select({
      source: tickets.source,
      ...additive,
      csatSum: sql<number>`coalesce(sum(${tickets.csatScore}), 0)::int`,
    })
    .from(tickets)
    .where(inPeriod(range))
    .groupBy(tickets.source);
}

/**
 * Момент завершения обращения: дата решения, а у закрытого без решения (автозакрытие из ожидания, закрытие клиентом)
 * дата закрытия. Выражение совпадает с индексом hdt_tickets_i26 (миграция 0066) и записано через CASE: условие по
 * COALESCE планировщик не берёт в индекс раньше политик RLS.
 */
const FINISHED_ON = sql`(case when ${tickets.resolvedOn} is not null then ${tickets.resolvedOn} else ${tickets.closedOn} end)`;

/**
 * Завершено за период (FR-MET-01): обращения, решённые или закрытые в периоде, когда бы они ни были созданы. Считается
 * по текущему состоянию: открытое заново не завершено, объединённый дубль закрыт объединением и не считается.
 * Отдельный запрос по частичному индексу hdt_tickets_i26.
 */
export async function finishedTx(tx: Tx, range: Range): Promise<number> {
  const [row] = await tx
    .select({ n: count() })
    .from(tickets)
    .where(
      and(
        sql`${FINISHED_ON} >= ${range.from.toISOString()}::timestamptz`,
        sql`${FINISHED_ON} < ${range.to.toISOString()}::timestamptz`,
        inArray(tickets.status, [...SETTLED_STATUSES]),
        isNull(tickets.mergedIntoId),
        noProblem(range),
        ofOrg(range),
      ),
    );
  return row?.n ?? 0;
}

export type RespondedRow = {
  createdOn: Date;
  firstRespondedOn: Date;
  priority: string;
};

/** Обращения периода с первым ответом: по ним считается время первого ответа. Не больше limit строк, старые первыми. */
export async function respondedRowsTx(
  tx: Tx,
  range: Range,
  limit: number,
): Promise<RespondedRow[]> {
  const rows = await tx
    .select({
      createdOn: tickets.createdOn,
      firstRespondedOn: tickets.firstRespondedOn,
      priority: tickets.priority,
    })
    .from(tickets)
    .where(
      and(
        inPeriod(range),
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

export type ResolvedRow = {
  ticketId: string;
  createdOn: Date;
  resolvedOn: Date;
  priority: string;
  queue: string;
  pausedMinutes: number;
};

/** Решённые обращения периода: время решения и линии. Не больше limit строк, старые первыми. */
export async function resolvedRowsTx(
  tx: Tx,
  range: Range,
  limit: number,
): Promise<ResolvedRow[]> {
  const rows = await tx
    .select({
      ticketId: tickets.ticketId,
      createdOn: tickets.createdOn,
      resolvedOn: tickets.resolvedOn,
      priority: tickets.priority,
      queue: tickets.queue,
      pausedMinutes: tickets.slaPausedMinutes,
    })
    .from(tickets)
    .where(and(inPeriod(range), RESOLVED))
    .orderBy(asc(tickets.createdOn))
    .limit(limit);
  return rows.flatMap((row) =>
    row.resolvedOn ? [{ ...row, resolvedOn: row.resolvedOn }] : [],
  );
}

/** Сколько обращений запрашивается за раз по списку идентификаторов. */
const ID_BATCH = 1000;

/**
 * События смены очереди и статуса по обращениям: из них восстанавливается путь по линиям. Прежнюю очередь сотрудник
 * пишет в поле from, правило автоматизации в поле was (core/automation.ts): читаются оба.
 */
export async function lineEventsTx(
  tx: Tx,
  ticketIds: readonly string[],
): Promise<Map<string, LineEvent[]>> {
  const byTicket = new Map<string, LineEvent[]>();
  for (let start = 0; start < ticketIds.length; start += ID_BATCH) {
    const rows = await tx
      .select({
        ticketId: ticketEvents.ticketId,
        kind: ticketEvents.kind,
        from: sql<
          string | null
        >`coalesce(${ticketEvents.payload}->>'from', ${ticketEvents.payload}->>'was')`,
        // Передача помощником (план M5b, задача 10): помощник перестаёт вести обращение.
        to: sql<
          string | null
        >`case when ${ticketEvents.kind} = 'ai_handoff' then 'handed_off' else ${ticketEvents.payload}->>'to' end`,
        at: ticketEvents.createdOn,
      })
      .from(ticketEvents)
      .where(
        and(
          inArray(
            ticketEvents.ticketId,
            ticketIds.slice(start, start + ID_BATCH),
          ),
          inArray(ticketEvents.kind, [
            "queue",
            "status",
            "ai_state",
            "ai_handoff",
          ]),
        ),
      )
      .orderBy(asc(ticketEvents.createdOn), asc(ticketEvents.eventId));
    for (const row of rows) {
      const list = byTicket.get(row.ticketId) ?? [];
      list.push({
        kind:
          row.kind === "ai_state" || row.kind === "ai_handoff"
            ? "ai"
            : (row.kind as "queue" | "status"),
        from: row.from,
        to: row.to,
        at: row.at,
      });
      byTicket.set(row.ticketId, list);
    }
  }
  return byTicket;
}

export type BreakdownRow = Counters & { key: string | null };

/**
 * Срез периода по организациям или модулям (FR-MET-04): больше обращений выше, при равенстве по ключу. По текущей
 * линии и текущему исполнителю (аудит удобства, С11; решение 0317) тот же счёт для среза нарушений сроков.
 */
export function breakdownTx(
  tx: Tx,
  range: Range,
  by: "org" | "module" | "queue" | "assignee",
  now: Date,
  page: { limit: number; offset: number },
): Promise<BreakdownRow[]> {
  const column =
    by === "org"
      ? tickets.orgId
      : by === "module"
        ? tickets.moduleId
        : by === "queue"
          ? tickets.queue
          : tickets.assigneeId;
  return tx
    .select({ key: sql<string | null>`${column}`, ...counters(now) })
    .from(tickets)
    .where(inPeriod(range))
    .groupBy(column)
    .orderBy(sql`count(*) desc`, sql`${column} asc nulls last`)
    .limit(page.limit)
    .offset(page.offset);
}

export type LowRatingRow = {
  number: number;
  orgId: string;
  assigneeId: string | null;
  score: number;
  reason: string | null;
  comment: string | null;
  createdOn: Date;
  reviewNote: string | null;
  reviewedBy: string | null;
  reviewedOn: Date | null;
};

/** Обращения периода с оценкой от 1 до 3 (FR-MET-07), новые первыми. */
export async function lowRatingsTx(
  tx: Tx,
  range: Range,
  limit: number,
): Promise<LowRatingRow[]> {
  const rows = await tx
    .select({
      number: tickets.number,
      orgId: tickets.orgId,
      assigneeId: tickets.assigneeId,
      score: tickets.csatScore,
      reason: tickets.csatReason,
      comment: tickets.csatComment,
      createdOn: tickets.createdOn,
      reviewNote: tickets.csatReviewNote,
      reviewedBy: tickets.csatReviewedBy,
      reviewedOn: tickets.csatReviewedOn,
    })
    .from(tickets)
    .where(and(inPeriod(range), lte(tickets.csatScore, 3)))
    .orderBy(desc(tickets.createdOn), desc(tickets.ticketId))
    .limit(limit);
  return rows.map((row) => ({ ...row, score: row.score ?? 0 }));
}

export type RequestRow = {
  number: number;
  createdOn: Date;
  orgId: string;
  moduleId: string | null;
  type: string;
  priority: string;
  source: string;
  status: string;
  firstRespondedOn: Date | null;
  resolvedOn: Date | null;
  pausedMinutes: number;
  merged: boolean;
  firstResponseBreached: boolean;
  resolutionBreached: boolean;
  score: number | null;
};

/** Обращения периода для выгрузки: по строке на обращение, без темы, описания и переписки (решение 16). */
export function requestRowsTx(
  tx: Tx,
  range: Range,
  limit: number,
): Promise<RequestRow[]> {
  return tx
    .select({
      number: tickets.number,
      createdOn: tickets.createdOn,
      orgId: tickets.orgId,
      moduleId: tickets.moduleId,
      type: sql<string>`${tickets.type}`,
      priority: sql<string>`${tickets.priority}`,
      source: sql<string>`${tickets.source}`,
      status: sql<string>`${tickets.status}`,
      firstRespondedOn: tickets.firstRespondedOn,
      resolvedOn: tickets.resolvedOn,
      pausedMinutes: tickets.slaPausedMinutes,
      merged: sql<boolean>`${tickets.mergedIntoId} is not null`,
      firstResponseBreached: sql<boolean>`${tickets.firstResponseBreachedOn} is not null`,
      resolutionBreached: sql<boolean>`${tickets.resolutionBreachedOn} is not null`,
      score: tickets.csatScore,
    })
    .from(tickets)
    .where(inPeriod(range))
    .orderBy(asc(tickets.createdOn), asc(tickets.ticketId))
    .limit(limit);
}

/**
 * Заметка руководителя о разборе низкой оценки (FR-MET-07). Одной транзакцией: колонки обращения, внутреннее событие
 * истории и запись журнала. В журнал текст заметки не идёт. Роль и оценку проверяет ещё и триггер базы (миграция 0064).
 */
export async function saveCsatReviewTx(
  actor: StaffActor,
  number: number,
  note: string,
): Promise<void> {
  await withActor(actor, async (tx) => {
    const [ticket] = await tx
      .select({
        ticketId: tickets.ticketId,
        orgId: tickets.orgId,
        score: tickets.csatScore,
        hadNote: sql<boolean>`${tickets.csatReviewNote} is not null`,
      })
      .from(tickets)
      .where(eq(tickets.number, number))
      .limit(1)
      .for("update");
    if (!ticket) throw new HdtError("not_found");
    if (ticket.score === null || ticket.score > 3)
      throw new HdtError("invalid_input");
    await tx
      .update(tickets)
      .set({
        csatReviewNote: note,
        csatReviewedBy: actor.userId,
        csatReviewedOn: sql`now()`,
      })
      .where(eq(tickets.ticketId, ticket.ticketId));
    await tx.insert(ticketEvents).values({
      orgId: ticket.orgId,
      ticketId: ticket.ticketId,
      kind: "csat_review",
      actorType: "staff",
      actorId: actor.userId,
      payload: { score: ticket.score, note },
      isInternal: true,
    });
    await writeAudit(tx, {
      action: "ticket.csat_reviewed",
      objectType: "ticket",
      objectId: ticket.ticketId,
      orgId: ticket.orgId,
      diff: { score: ticket.score, updated: ticket.hadNote },
    });
  });
}

/** Запись журнала от имени сотрудника отдельной транзакцией: выгрузка данных не меняет, но должна быть записана. */
export async function auditAsStaff(
  actor: StaffActor,
  entry: AuditEntry,
): Promise<void> {
  await withActor(actor, (tx) => writeAudit(tx, entry));
}

// --- Показатели AI-помощника (план M5b, задача 10; FR-MET-06, FR-AI-18) ---

export type AssistantTicketStats = {
  handled: number;
  resolvedByAi: number;
  handoffs: { reason: string; count: number }[];
  /** Секунды от создания до первого сообщения помощника, по обращениям помощника периода. */
  firstReplySeconds: number[];
  csatCount: number;
  csatSum: number;
  reopenedAfterHelped: number;
};

/**
 * Обращения периода (по дате создания, индекс hdt_tickets_i25), которые вёл помощник: решено помощником, передачи по
 * причинам, время первого ответа помощника (сообщения по индексу hdt_ticket_messages_i1), оценки решённых помощником,
 * открытые заново после "Помогло" (событие ai_feedback "helped", после него переход из "Решено" в работу).
 */
export async function assistantStatsTx(
  tx: Tx,
  range: Range,
): Promise<AssistantTicketStats> {
  const scope = and(
    inPeriod(range),
    sql`${tickets.aiState} <> 'none'`,
    isNull(tickets.mergedIntoId),
  );
  const [totals] = await tx
    .select({
      handled: sql<number>`count(*)::int`,
      resolvedByAi: sql<number>`count(*) filter (where ${tickets.aiState} = 'resolved_by_ai')::int`,
      csatCount: sql<number>`count(${tickets.csatScore}) filter (where ${tickets.aiState} = 'resolved_by_ai')::int`,
      csatSum: sql<number>`coalesce(sum(${tickets.csatScore}) filter (where ${tickets.aiState} = 'resolved_by_ai'), 0)::int`,
      reopened: sql<number>`count(*) filter (where exists (
        select 1 from hdt_ticket_events h join hdt_ticket_events r on r.ticket_id = h.ticket_id and r.created_on > h.created_on
         where h.ticket_id = hdt_tickets.ticket_id and h.kind = 'ai_feedback' and h.payload ->> 'choice' = 'helped'
           and r.kind = 'status' and r.payload ->> 'from' = 'resolved' and r.payload ->> 'to' <> 'closed'))::int`,
    })
    .from(tickets)
    .where(scope);
  const handoffs = await tx
    .select({
      reason: sql<string>`${tickets.aiHandoffReason}`,
      count: sql<number>`count(*)::int`,
    })
    .from(tickets)
    .where(and(scope, isNotNull(tickets.aiHandoffReason)))
    .groupBy(tickets.aiHandoffReason)
    .orderBy(tickets.aiHandoffReason);
  const firsts = await tx
    .select({
      seconds: sql<number>`extract(epoch from (select min(m.created_on) from hdt_ticket_messages m where m.ticket_id = hdt_tickets.ticket_id and m.author_type = 'ai') - hdt_tickets.created_on)::float`,
    })
    .from(tickets)
    .where(scope);
  return {
    handled: totals?.handled ?? 0,
    resolvedByAi: totals?.resolvedByAi ?? 0,
    handoffs,
    firstReplySeconds: firsts.flatMap((r) =>
      r.seconds === null ? [] : [Number(r.seconds)],
    ),
    csatCount: totals?.csatCount ?? 0,
    csatSum: totals?.csatSum ?? 0,
    reopenedAfterHelped: totals?.reopened ?? 0,
  };
}

// --- Сводка пилота (план M9, задача 3, решение 13; ТЗ 16.7) ---

export type PilotCounters = {
  /** Обращения пилотных организаций, созданные в периоде, без дублей. */
  total: number;
  /** Из них заведены сотрудником с отметкой "откуда пришло" (пришли мимо портала). */
  bypass: number;
  telegram: number;
  firstResponseTotal: number;
  firstResponseOk: number;
  resolutionTotal: number;
  resolutionOk: number;
  rated: number;
  csatHigh: number;
  /** Обращения, которые вёл помощник, и решённые им без сотрудника (FR-MET-06). */
  aiHandled: number;
  aiResolved: number;
};

/**
 * Счётчики сводки пилота одним запросом по обращениям периода пилотных организаций. Определения те же, что у сводки
 * показателей (сроки, оценки) и показателей помощника (assistantStatsTx); дубли не считаются нигде.
 */
export async function pilotCountersTx(
  tx: Tx,
  range: Range,
  orgIds: readonly string[],
  now: Date,
): Promise<PilotCounters> {
  const all = counters(now);
  const [row] = await tx
    .select({
      total: count(),
      bypass: count(isNotNull(tickets.intakeChannel)),
      telegram: count(eq(tickets.intakeChannel, "telegram")),
      firstResponseTotal: all.firstResponseTotal,
      firstResponseOk: all.firstResponseOk,
      resolutionTotal: all.resolutionTotal,
      resolutionOk: all.resolutionOk,
      rated: all.rated,
      csatHigh: all.csatHigh,
      aiHandled: count(sql`${tickets.aiState} <> 'none'`),
      aiResolved: count(sql`${tickets.aiState} = 'resolved_by_ai'`),
    })
    .from(tickets)
    .where(
      and(
        inPeriod(range),
        inArray(tickets.orgId, [...orgIds]),
        isNull(tickets.mergedIntoId),
      ),
    );
  return (
    row ?? {
      total: 0,
      bypass: 0,
      telegram: 0,
      firstResponseTotal: 0,
      firstResponseOk: 0,
      resolutionTotal: 0,
      resolutionOk: 0,
      rated: 0,
      csatHigh: 0,
      aiHandled: 0,
      aiResolved: 0,
    }
  );
}

// --- Второе число решения ТЗ 83 (план W9, задача 4, решение 0184) ---

/** Обращение-вопрос основания: решение помощника, отметка сотрудника и номера решений из ссылок в ответах клиенту. */
export type KnowledgeBaseRow = {
  ticketId: string;
  createdOn: Date;
  solutionId: string | null;
  knowledgeArticleId: string | null;
  links: number[];
};

/**
 * Основание доли вопросов с готовым ответом и признаки (б) и (г): обращения пилотных организаций с типом question,
 * созданные в периоде, без дублей (фильтры те же, что у pilotCountersTx), и номера решений из ссылок {HUB_URL}/.../
 * help/a/{номер} в публичных сообщениях сотрудников этих обращений. Сообщения отбираются по обращениям основания (их
 * сотни за месяц пилота), а не по всем сообщениям; тексты наружу не уходят, только номера.
 */
export async function knowledgeShareCountersTx(
  tx: Tx,
  range: Range,
  orgIds: readonly string[],
  hubUrl: string,
): Promise<KnowledgeBaseRow[]> {
  const base = and(
    inPeriod(range),
    inArray(tickets.orgId, [...orgIds]),
    isNull(tickets.mergedIntoId),
    eq(tickets.type, "question"),
  ) as SQL;
  const rows = await tx
    .select({
      ticketId: tickets.ticketId,
      createdOn: tickets.createdOn,
      solutionId: tickets.solutionId,
      knowledgeArticleId: tickets.knowledgeArticleId,
    })
    .from(tickets)
    .where(base);
  if (rows.length === 0) return [];
  const messages = await tx
    .select({ ticketId: ticketMessages.ticketId, body: ticketMessages.body })
    .from(ticketMessages)
    .where(
      and(
        inArray(
          ticketMessages.ticketId,
          tx.select({ id: tickets.ticketId }).from(tickets).where(base),
        ),
        eq(ticketMessages.authorType, "staff"),
        eq(ticketMessages.isInternal, false),
        sql`${ticketMessages.body} like '%/help/a/%'`,
      ),
    );
  const links = new Map<string, number[]>();
  for (const m of messages)
    links.set(m.ticketId, [
      ...new Set([
        ...(links.get(m.ticketId) ?? []),
        ...helpLinkNumbers(m.body, hubUrl),
      ]),
    ]);
  return rows.map((r) => ({ ...r, links: links.get(r.ticketId) ?? [] }));
}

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
        sql`${decided} and ${tickets.firstResponseBreachedOn} is null`,
      ),
      callbackTotal: count(
        sql`${decided} and ${tickets.callbackSlaOn} is not null`,
      ),
      callbackOk: count(
        sql`${decided} and ${tickets.callbackSlaOn} is not null and ${tickets.firstResponseBreachedOn} is null`,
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

export type ClientHealthRow = Counters & {
  orgId: string;
  low: number;
  reopened: number;
  urgent: number;
};

/**
 * Качество работы с клиентом по организациям (план SQ1, шаг SQ1-6; решение 0426): счётчики периода (по дате создания)
 * плюс низкие оценки 1-3, открытые заново (статус из "Решено" обратно в работу) и срочные P1. orgId в range: одна
 * организация. Больше обращений выше.
 */
export function clientHealthTx(
  tx: Tx,
  range: Range,
  now: Date,
  limit: number,
): Promise<ClientHealthRow[]> {
  return tx
    .select({
      orgId: tickets.orgId,
      ...counters(now),
      low: count(sql`${tickets.csatScore} <= 3`),
      reopened: count(
        sql`exists (select 1 from hdt_ticket_events e where e.ticket_id = ${tickets.ticketId} and e.kind = 'status' and e.payload ->> 'from' = 'resolved' and e.payload ->> 'to' <> 'closed')`,
      ),
      urgent: count(sql`${tickets.priority} = 'p1'`),
    })
    .from(tickets)
    .where(and(inPeriod(range), isNull(tickets.mergedIntoId)))
    .groupBy(tickets.orgId)
    .orderBy(sql`count(*) desc`, asc(tickets.orgId))
    .limit(limit);
}
