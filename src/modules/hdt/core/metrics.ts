import 'server-only';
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
} from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { type StaffActor, withActor } from '@/db/with-actor';
import { type AuditEntry, writeAudit } from '@/modules/hdc/api';
import { HdtError } from '../error';
import type { AdditiveCounters, Counters, LineEvent } from '../metrics-util';
import { SETTLED_STATUSES } from '../pref';
import { ticketEvents, ticketMessages, tickets } from '../schema';
import { firstResponseBreach, resolutionBreach } from './sla';

// Модуль hdt, слой core: запросы показателей (FR-MET-01, 03, 04, 07, 10, FR-LINE-08; план M8, задача 9, решение 15;
// каналы FR-MET-10: план M6, задача 8).
//
// Определение, общее для всех блоков: "обращения периода" это обращения, СОЗДАННЫЕ в периоде. Каждый блок считается
// одним запросом по индексу даты создания (hdt_tickets_i25), без таблиц накопления и без кеша. Обращение, созданное
// раньше периода и решённое в нём, в показатели периода не входит: оно учтено в периоде своего создания.
// Исключение одно: счётчик "завершено за период" (finishedTx) считает обращения, решённые или закрытые в периоде,
// когда бы они ни были созданы: FR-MET-01 просит новые и закрытые обращения.
//
// Соблюдение SLA: доля обращений периода без нарушения среди тех, у кого исход по сроку уже известен. Первый ответ: ответ дан, либо отметка стоит, либо срок прошёл.
// Решение: обращение решено, либо отметка стоит, либо срок прошёл и не стоит на паузе. Объединённые дубли в расчёт
// сроков и в "решено" не входят: их закрывает объединение, а не работа над ними. Нарушение это отметка (колонки
// *_breached_on) или прошедший срок, до которого минутная задача ещё не дошла (решение 0673).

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
  line?: 'support' | 'sales';
  orgId?: string;
};

export const noProblem = (range: Range): SQL | undefined =>
  range.withoutProblems ? isNull(tickets.knownProblemId) : undefined;
export const ofLine = (range: Range): SQL | undefined =>
  range.line === 'sales'
    ? eq(tickets.queue, 'sales')
    : range.line === 'support'
      ? ne(tickets.queue, 'sales')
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

export const firstResponseDecided = (now: Date) =>
  sql`(${tickets.mergedIntoId} is null and (${tickets.firstRespondedOn} is not null or ${tickets.firstResponseBreachedOn} is not null or ${tickets.firstResponseDueOn} < ${now.toISOString()}::timestamptz))`;
export const resolutionDecided = (now: Date) =>
  sql`(${tickets.mergedIntoId} is null and not ${WITHDRAWN} and (${RESOLVED} or ${tickets.resolutionBreachedOn} is not null or (${tickets.resolutionDueOn} < ${now.toISOString()}::timestamptz and ${tickets.slaPausedOn} is null)))`;

export const count = (where?: SQL) =>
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
    sql`${firstResponseDecided(now)} and ${firstResponseBreach(now)} is null`,
  ),
  resolutionTotal: count(resolutionDecided(now)),
  resolutionOk: count(
    sql`${resolutionDecided(now)} and ${resolutionBreach(now)} is null`,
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
export const FINISHED_ON = sql`(case when ${tickets.resolvedOn} is not null then ${tickets.resolvedOn} else ${tickets.closedOn} end)`;

/**
 * Завершено за период (FR-MET-01): обращения, решённые или закрытые в периоде, когда бы они ни были созданы. Считается
 * по текущему состоянию: открытое заново не завершено, объединённый дубль закрыт объединением и не считается.
 * Отдельный запрос по частичному индексу hdt_tickets_i26.
 */
export const finishedWhere = (range: Range) => and(
  sql`${FINISHED_ON} >= ${range.from.toISOString()}::timestamptz`,
  sql`${FINISHED_ON} < ${range.to.toISOString()}::timestamptz`,
  inArray(tickets.status, [...SETTLED_STATUSES]),
  isNull(tickets.mergedIntoId),
  noProblem(range),
  ofOrg(range),
  ofLine(range),
);

export async function finishedTx(tx: Tx, range: Range): Promise<number> {
  const [row] = await tx.select({ n: count() }).from(tickets).where(finishedWhere(range));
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
            'queue',
            'status',
            'ai_state',
            'ai_handoff',
          ]),
        ),
      )
      .orderBy(asc(ticketEvents.createdOn), asc(ticketEvents.eventId));
    for (const row of rows) {
      const list = byTicket.get(row.ticketId) ?? [];
      list.push({
        kind:
          row.kind === 'ai_state' || row.kind === 'ai_handoff'
            ? 'ai'
            : (row.kind as 'queue' | 'status'),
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
  by: 'org' | 'module' | 'queue' | 'assignee',
  now: Date,
  page: { limit: number; offset: number },
): Promise<BreakdownRow[]> {
  const column =
    by === 'org'
      ? tickets.orgId
      : by === 'module'
        ? tickets.moduleId
        : by === 'queue'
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
  ticketId: string;
  /** Дата создания текстом базы для ключа листания: Date теряет микросекунды. */
  createdKey: string;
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

/**
 * Обращения периода для выгрузки: по строке на обращение, без темы, описания и переписки (решение 16). after: ключ
 * последней строки прошлой пачки (HDT2, М23), следующая пачка без смещения. now: момент отчёта, по нему видно
 * нарушение без отметки, как в сводке.
 */
export function requestRowsTx(
  tx: Tx,
  range: Range,
  limit: number,
  now: Date,
  after?: { createdKey: string; ticketId: string },
): Promise<RequestRow[]> {
  return tx
    .select({
      ticketId: tickets.ticketId,
      createdKey: sql<string>`${tickets.createdOn}::text`,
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
      firstResponseBreached: sql<boolean>`${firstResponseBreach(now)} is not null`,
      resolutionBreached: sql<boolean>`${resolutionBreach(now)} is not null`,
      score: tickets.csatScore,
    })
    .from(tickets)
    .where(
      and(
        inPeriod(range),
        // Ключ раскрыт: граница по дате создания идёт условием индекса hdt_tickets_i25, сравнение строк целиком
        // планировщик отдавал индексу организации с пропуском ведущей колонки.
        after
          ? sql`${tickets.createdOn} >= ${after.createdKey}::timestamptz and (${tickets.createdOn} > ${after.createdKey}::timestamptz or ${tickets.ticketId} > ${after.ticketId}::uuid)`
          : undefined,
      ),
    )
    .orderBy(asc(tickets.createdOn), asc(tickets.ticketId))
    .limit(limit);
}

/** Сколько обращений периода в выгрузке, не дальше limit: строка об усечении идёт первой в файле (HDT2, М23). */
export async function requestCountUpToTx(
  tx: Tx,
  range: Range,
  limit: number,
): Promise<number> {
  const capped = tx
    .select({ one: sql`1` })
    .from(tickets)
    .where(inPeriod(range))
    .limit(limit)
    .as('capped');
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(capped);
  return row?.n ?? 0;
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
      .for('update');
    if (!ticket) throw new HdtError('not_found');
    if (ticket.score === null || ticket.score > 3)
      throw new HdtError('invalid_input');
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
      kind: 'csat_review',
      actorType: 'staff',
      actorId: actor.userId,
      payload: { score: ticket.score, note },
      isInternal: true,
    });
    await writeAudit(tx, {
      action: 'ticket.csat_reviewed',
      objectType: 'ticket',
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

/**
 * Обращения организаций за последние recentDays дней и за priorDays дней до них (план ST1, Б1: всплеск обращений).
 * Дубли не считаются. orgId: одна организация. Отбор по индексу даты создания (i25).
 */
export function ticketVolumeTx(
  tx: Tx,
  opts: { now: Date; recentDays: number; priorDays: number; orgId?: string },
): Promise<{ orgId: string; recent: number; prior: number }[]> {
  const day = 86_400_000;
  const split = new Date(opts.now.getTime() - opts.recentDays * day);
  const start = new Date(split.getTime() - opts.priorDays * day);
  return tx
    .select({
      orgId: tickets.orgId,
      recent: count(sql`${tickets.createdOn} >= ${split}`),
      prior: count(sql`${tickets.createdOn} < ${split}`),
    })
    .from(tickets)
    .where(and(gte(tickets.createdOn, start), lt(tickets.createdOn, opts.now), isNull(tickets.mergedIntoId), opts.orgId ? eq(tickets.orgId, opts.orgId) : undefined))
    .groupBy(tickets.orgId);
}

/** Знаки шаблона LIKE в слове ищутся как текст. */
const likeText = (word: string) => `%${word.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/**
 * Обращения, где клиент назвал конкурента (стратегия Smartup, 3.5; план ST1, Б2): сообщения клиента, не внутренние,
 * с одним из слов без учёта регистра, с момента since. Поиск в базе, модели AI ничего не передаётся. Обращения
 * берутся по дате изменения (индекс i14): новое сообщение клиента меняет обращение. Пустой список слов: ничего.
 */
export async function competitorTicketsTx(
  tx: Tx,
  opts: { words: readonly string[]; since: Date; orgId?: string },
): Promise<{ orgId: string; tickets: number; lastMention: string }[]> {
  if (opts.words.length === 0) return [];
  const patterns = opts.words.map(likeText);
  return tx
    .select({ orgId: tickets.orgId, tickets: sql<number>`count(distinct ${tickets.ticketId})::int`, lastMention: sql<string>`max(${ticketMessages.messageId}::text)` })
    .from(tickets)
    .innerJoin(ticketMessages, eq(ticketMessages.ticketId, tickets.ticketId))
    .where(
      and(
        gte(tickets.modifiedOn, opts.since),
        gte(ticketMessages.createdOn, opts.since),
        eq(ticketMessages.authorType, 'client'),
        eq(ticketMessages.isInternal, false),
        sql`${ticketMessages.body} ilike any (${sql.param(patterns)}::text[])`,
        opts.orgId ? eq(tickets.orgId, opts.orgId) : undefined,
      ),
    )
    .groupBy(tickets.orgId);
}
