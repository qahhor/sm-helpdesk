import 'server-only';
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, ne, or, type SQL, sql } from 'drizzle-orm';
import { searchText } from '@/db/search';
import type { Tx } from '@/db/client';
import { type StaffActor, withActor } from '@/db/with-actor';
import { HdtError } from '../error';
import { type AiHandoffReason, AI_SILENCE_SEC, type Priority, type Queue, type TicketSource, type TicketStatus } from '../pref';
import { queueViews, savedFilters, type SavedQuery, ticketMessages, tickets } from '../schema';
import { SERVICE_ORG_ID } from '@/modules/hdu/api/guests';
import type { SlaConfig, Tag } from '@/modules/hdr/api';
import type { QueueKey, QueueSort } from './agent-queue-keys';
import { ticketTagsTx } from './tags';
import { calendarFor, FIRST_RESPONSE_SLA_RUNS, RESOLUTION_SLA_RUNS, shownSlaStart, slaPhase } from './sla';
import { UNIDENTIFIED_OPEN } from './unidentified';

// Модуль hdt, слой core: очереди рабочего места (FR-AG-01, FR-AG-10, FR-AG-14, FR-AG-18; план M3, задача 5).
// Читает сотрудник под своим актором: политики RLS отдают ему все обращения, а условия очереди задаёт код.

export { QUEUE_KEYS, QUEUE_SORTS, type QueueKey, type QueueSort } from './agent-queue-keys';

/**
 * textIds: обращения, найденные по тексту в Typesense (план W6, решение 4). Есть: условие ticket_id = any(ids) вместо
 * двух containsText по теме и описанию. Нет (Typesense выключен или не ответил): прежний containsText.
 */
export type QueueSearch = { number?: number; text?: string; original?: boolean; textIds?: string[]; completeInSql?: boolean; orgIds: string[]; authorIds: string[] };

export type QueueRecord = {
  ticketId: string;
  number: number;
  title: string;
  status: TicketStatus;
  priority: Priority;
  orgId: string;
  assigneeId: string | null;
  queue: Queue;
  createdOn: Date;
  firstRespondedOn: Date | null;
  dueOn: Date | null;
  snoozedUntil: Date | null;
  snoozeReturnedOn: Date | null;
  /**
   * Значение сортировки с точностью базы (микросекунды, UTC): ключ листания вместе с ticketId (решение 0040, пункт 5;
   * план HDT1, М4). Время изменения, срок или начало ожидания клиента, смотря по сортировке; null, если значения нет.
   */
  sortKey: string | null;
  clientWaitingSince: Date | null;
  /** Причина передачи помощником (очередь "После AI", FR-AG-19). */
  aiHandoffReason: AiHandoffReason | null;
  /** Клиент попросил закрыть (решение 0317). */
  closeRequestedOn: Date | null;
  /** Канал обращения: подпись под темой в строке очереди (план U2, шаг U2-11а). */
  source: TicketSource;
  /** Срок уже нарушался (отметка первого ответа или решения): строка помнит это после смены приоритета (решение 0318). */
  breachedBefore: boolean;
  /** Начала сроков (slaStarts): подсветка "скоро" от того же начала, что событие правил (аудит 06.12.2026, С4). */
  boundOn: Date | null;
  aiHandoffOn: Date | null;
  mode: string;
  liveSlaOn: Date | null;
  callbackSlaOn: Date | null;
  /** Теги обращения (FR-AUTO-13): читаются той же транзакцией, только если список их просил. */
  tags: Tag[];
};

// Условие частичных индексов открытых обращений записано буквально.
const OPEN = sql`${tickets.status} not in ('resolved', 'closed')`;
/** Ближайший срок: первого ответа, пока его не было, иначе решения. */
const dueOn = sql<Date | null>`case when ${tickets.firstRespondedOn} is null then ${tickets.firstResponseDueOn} else ${tickets.resolutionDueOn} end`.mapWith(
  tickets.firstResponseDueOn,
);
/** Помощник не отвечает или молчит дольше 90 секунд (решение 5, слой в): условие считается при показе. */
const AI_NOT_ANSWERING = sql`(${tickets.aiState} <> 'active' or ${tickets.createdOn} < now() - make_interval(secs => ${AI_SILENCE_SEC}))`;
/** Помощник ведёт обращение, клиент написал дольше 90 секунд назад, а сообщения помощника после этого нет (M3). */
const AI_SILENT_AFTER_CLIENT = sql`(${tickets.aiState} = 'active' and ${tickets.lastClientMessageOn} < now() - make_interval(secs => ${AI_SILENCE_SEC})
  and ${tickets.lastClientMessageOn} > coalesce((select max(m.created_on) from hdt_ticket_messages m where m.ticket_id = ${tickets.ticketId} and m.author_type = 'ai'), '-infinity'))`;
/** Отложенное до своего времени (решение 13 плана M3). */
const notSnoozed = or(isNull(tickets.snoozedUntil), lt(tickets.snoozedUntil, sql`now()`)) as SQL;

/**
 * Условие очереди с линией сотрудника (EXT1-5, решение 0348): у роли продаж каждая очередь только из обращений продаж
 * ("Продажи" не видят очередей поддержки), у первой и второй линии без них (обращения продаж они не ведут). Care и
 * администратор видят обе линии; "Мои" у всех по исполнителю.
 */
function queueWhere(queue: QueueKey, me: string, role: StaffActor['staffRole']): SQL | undefined {
  if (queue === 'mine') return and(eq(tickets.assigneeId, me), ne(tickets.status, 'closed'));
  if (queue === 'all') return lineWhere(role);
  return and(availableWhere(role), queueCondition(queue));
}

function lineWhere(role: StaffActor['staffRole']) {
  if (role === 'sales') return eq(tickets.queue, 'sales');
  if (role === 'agent_l1' || role === 'agent_l2') return ne(tickets.queue, 'sales');
}

// Список и счётчики используют одну область. В агрегате она проверяется один раз на строку.
function availableWhere(role: StaffActor['staffRole']) {
  return and(OPEN, notSnoozed, lineWhere(role));
}

/** Условие очереди внутри доступных открытых обращений (FR-AG-01). */
function queueCondition(queue: Exclude<QueueKey, 'mine' | 'all'>): SQL | undefined {
  switch (queue) {
    // Новые первой линии: переданное на вторую ждёт её в своей очереди (решение 0031, пункт 15). Письма с неизвестных
    // адресов ждут привязки в "Неопознанных" (решение 12 вехи M4) и в "Новые" не попадают.
    // Обращение у помощника первой линии в "Новые" не попадает, пока помощник может ответить: 90 секунд с создания
    // (план M5b, решение 5, слой в). Молчит дольше: стоит в "Новых", даже если фоновый процесс остановлен совсем.
    case 'new':
      return and(eq(tickets.status, 'new'), eq(tickets.queue, 'l1'), ne(tickets.orgId, SERVICE_ORG_ID), AI_NOT_ANSWERING);
    // "После AI" (решение 19): передано помощником, сотрудник клиенту ещё не ответил. После передачи срок первого
    // ответа начинается заново и first_responded_on пуст до ответа сотрудника (решение 15).
    // Клиент ответил помощнику, а тот молчит дольше 90 секунд (фоновый процесс остановлен, сторож не сработал): тоже
    // здесь, иначе обращение "В работе" без исполнителя не стоит ни в одной очереди (независимая проверка M5b, M3).
    case 'after_ai':
      // Решённое кнопкой "Помогло" и открытое снова, пока система не перевела его в handed_off: тоже здесь (I3).
      return or(and(eq(tickets.aiState, 'handed_off'), isNull(tickets.firstRespondedOn)), eq(tickets.aiState, 'resolved_by_ai'), AI_SILENT_AFTER_CLIENT);
    // "AI ответил, клиент молчит": помощник ведёт обращение и ждёт реакции клиента на свой ответ.
    case 'ai_waiting':
      return and(eq(tickets.aiState, 'active'), eq(tickets.status, 'waiting_customer'));
    case 'l2':
      return eq(tickets.queue, 'l2');
    // Линия продаж (EXT1-5): открытые обращения продаж, и из "Неопознанных" тоже: лид с сайта часто без организации.
    case 'sales':
      return eq(tickets.queue, 'sales');
    case 'waiting':
      return eq(tickets.status, 'waiting_customer');
    case 'development':
      return eq(tickets.status, 'in_development');
    case 'breached':
      return or(
        isNotNull(tickets.firstResponseBreachedOn),
        isNotNull(tickets.resolutionBreachedOn),
        // До привязки "Неопознанных" срок перед клиентом не идёт (HDT2, Б14), как у отметок минутной задачи.
        and(isNull(tickets.firstRespondedOn), lt(tickets.firstResponseDueOn, sql`now()`), FIRST_RESPONSE_SLA_RUNS),
        and(ne(tickets.status, 'waiting_customer'), lt(tickets.resolutionDueOn, sql`now()`), RESOLUTION_SLA_RUNS),
      );
  }
}


/**
 * Обращения со сроком "скоро" (FR-SLA-06; план HDR2, 1.3): отвечает та же slaPhase, что рисует метку очереди. Запрос
 * только сужает: срок идёт и впереди, а записанный момент "скоро" наступил или уже снят событием.
 */
export async function soonTicketIdsTx(tx: Tx, actor: StaffActor, config: SlaConfig, now: Date): Promise<string[]> {
  const soonOn = sql`case when ${tickets.firstRespondedOn} is null then ${tickets.firstResponseSoonOn} else ${tickets.resolutionSoonOn} end`;
  const running = or(and(isNull(tickets.firstRespondedOn), FIRST_RESPONSE_SLA_RUNS), and(isNotNull(tickets.firstRespondedOn), RESOLUTION_SLA_RUNS));
  const rows = await tx
    .select({
      ticketId: tickets.ticketId, priority: tickets.priority, dueOn, createdOn: tickets.createdOn, firstRespondedOn: tickets.firstRespondedOn, boundOn: tickets.boundOn,
      aiHandoffOn: tickets.aiHandoffOn, mode: tickets.mode, liveSlaOn: tickets.liveSlaOn, callbackSlaOn: tickets.callbackSlaOn,
    })
    .from(tickets)
    .where(and(OPEN, ne(tickets.status, 'waiting_customer'), availableWhere(actor.staffRole), running, sql`${dueOn} > ${now.toISOString()}::timestamptz`, sql`coalesce(${soonOn}, '-infinity') <= ${now.toISOString()}::timestamptz`));
  return rows.filter((row) => slaPhase(row.dueOn, shownSlaStart(row), now, calendarFor(config, row.priority)) === 'soon').map((row) => row.ticketId);
}

// Срез открытой очереди MET1. Фильтр и список используют одно и то же условие.
export function liveConditions(actor: StaffActor, soonIds: readonly string[]) {
  const available = availableWhere(actor.staffRole);
  return {
    unassigned: and(available, isNull(tickets.assigneeId), AI_NOT_ANSWERING),
    waiting: and(available, isNotNull(tickets.clientWaitingSince), AI_NOT_ANSWERING),
    soon: soonIds.length > 0 ? inArray(tickets.ticketId, [...soonIds]) : sql`false`,
    breached: queueWhere('breached', actor.userId, actor.staffRole),
  };
}

/** Поиск (FR-AG-10): номер, текст темы и описания, организация, автор. Части соединяются через "или". */
function searchWhere(search: QueueSearch | undefined): SQL | undefined {
  if (!search) return undefined;
  const parts: SQL[] = [];
  if (search.number !== undefined) parts.push(eq(tickets.number, search.number));
  if (search.textIds) {
    if (search.textIds.length > 0) parts.push(inArray(tickets.ticketId, search.textIds));
  }
  if (search.text && (!search.textIds || search.completeInSql)) {
    parts.push(searchText(tickets.title, search.text, search.original ? 'literal' : 'text'),
      searchText(tickets.description, search.text, search.original ? 'literal' : 'long'));
    if (search.completeInSql) parts.push(sql`exists(select 1 from hdt_ticket_messages tm where tm.ticket_id = ${tickets.ticketId} and ${searchText(sql`tm.body`,search.text,'long')})`);
  }
  if (search.orgIds.length > 0) parts.push(inArray(tickets.orgId, search.orgIds));
  if (search.authorIds.length > 0) parts.push(inArray(tickets.authorId, search.authorIds));
  // Строка поиска была, а совпадений ни по чему нет: пусто, а не вся очередь.
  return parts.length > 0 ? (or(...parts) as SQL) : sql`false`;
}

/**
 * Фильтр по тегу (FR-AUTO-13): обращения, на которых стоит тег. Подзапрос идёт по индексу hdt_ticket_tags_i1
 * (tag_id, ticket_id) или по уникальному ключу (ticket_id, tag_id), смотря с какой стороны планировщику дешевле.
 */
function tagWhere(tagId: string | undefined): SQL | undefined {
  return tagId ? sql`exists (select 1 from hdt_ticket_tags tt where tt.ticket_id = ${tickets.ticketId} and tt.tag_id = ${tagId}::uuid)` : undefined;
}

/**
 * Отбор очереди (UX-A-09; решение 0303): приоритет, статус, исполнитель (null: без исполнителя), канал и организация
 * (план UX8, решение 4; идёт по индексу hdt_tickets_i1 (org_id, status)). Условия добавляются к условию очереди через
 * "и": отбор только сужает очередь, политики RLS остаются. Исполнителя "me" api подставляет из актора.
 */
export type QueueFilter = { priority?: Priority; status?: TicketStatus; assigneeId?: string | null; source?: TicketSource; orgId?: string };

function filterWhere(filter: QueueFilter | undefined, withStatus = true): SQL | undefined {
  if (!filter) return undefined;
  return and(
    filter.priority ? eq(tickets.priority, filter.priority) : undefined,
    withStatus && filter.status ? eq(tickets.status, filter.status) : undefined,
    filter.assigneeId === null ? isNull(tickets.assigneeId) : filter.assigneeId ? eq(tickets.assigneeId, filter.assigneeId) : undefined,
    filter.source ? eq(tickets.source, filter.source) : undefined,
    filter.orgId ? eq(tickets.orgId, filter.orgId) : undefined,
  );
}

function orderOf(sort: QueueSort) {
  if (sort === 'client_waiting') return [sql`${tickets.clientWaitingSince} asc nulls last`, asc(tickets.ticketId)];
  if (sort === 'updated') return [desc(tickets.modifiedOn), desc(tickets.ticketId)];
  return [sql`${dueOn} asc nulls last`, asc(tickets.ticketId)];
}

/** Значение, по которому идёт сортировка: время изменения, ожидание клиента или ближайший срок (как в orderOf). */
function sortValueOf(sort: QueueSort): SQL {
  if (sort === 'client_waiting') return sql`${tickets.clientWaitingSince}`;
  if (sort === 'updated') return sql`${tickets.modifiedOn}`;
  return sql`${dueOn}`;
}

/** Значение сортировки текстом с микросекундами в UTC: из него строится ключ листания. */
const sortKeyOf = (sort: QueueSort) => sql<string | null>`to_char((${sortValueOf(sort)}) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/** Ключ строки, после которой продолжается список: значение сортировки (null, если его нет) и идентификатор. */
export type QueueAfter = { key: string | null; ticketId: string };

/**
 * Строки после ключа (решение 0040, пункт 5; план HDT1, М4). Сравнение пары значений становится границей индекса
 * (modified_on DESC, ticket_id DESC), i33 (срок, ticket_id) или i34 (client_waiting_since, ticket_id): строки прошлых
 * страниц не читаются, смещения нет. У сортировок по сроку и ожиданию клиента пустые значения идут последними, а
 * сравнение пары их не находит: после строк со значением список добирается строками без значения по ticket_id.
 * run выполняет запрос с дополнительным условием и пределом; порядок задаёт сам запрос (orderOf).
 */
async function rowsAfter<T>(sort: QueueSort, after: QueueAfter | undefined, limit: number, run: (where: SQL | undefined, limit: number) => Promise<T[]>): Promise<T[]> {
  if (!after) return run(undefined, limit);
  if (sort === 'updated') {
    // Время изменения есть у каждого обращения: ключ без значения при этой сортировке ничего не продолжает.
    return after.key === null ? [] : run(sql`(${tickets.modifiedOn}, ${tickets.ticketId}) < (${after.key}::timestamptz, ${after.ticketId}::uuid)`, limit);
  }
  const value = sortValueOf(sort);
  if (after.key === null) return run(sql`${value} is null and ${tickets.ticketId} > ${after.ticketId}::uuid`, limit);
  const rows = await run(sql`(${value}, ${tickets.ticketId}) > (${after.key}::timestamptz, ${after.ticketId}::uuid)`, limit);
  return rows.length < limit ? [...rows, ...(await run(sql`${value} is null`, limit - rows.length))] : rows;
}

/** Что входит в список: очередь, поиск, тег и отбор. Сортировка задаёт порядок и ключ листания. */
type QueueScope = { queue: QueueKey; sort: QueueSort; search?: QueueSearch; tagId?: string; filter?: QueueFilter };

type QueueRowsInput = QueueScope & {
  withTags?: boolean;
  offset: number;
  limit: number;
  after?: QueueAfter;
};

/** Условие списка без отбора: очередь с линией сотрудника, поиск и тег. */
function scopeWhere(actor: StaffActor, scope: QueueScope): SQL | undefined {
  return and(queueWhere(scope.queue, actor.userId, actor.staffRole), searchWhere(scope.search), tagWhere(scope.tagId));
}

export async function queueRowsTx(actor: StaffActor, input: QueueRowsInput): Promise<QueueRecord[]> {
  return withActor(actor, (tx) => queueRowsIn(tx, actor, input));
}

/**
 * Сколько найденных обращений счётчики статусов берут из одного прохода поиска (план HDT1, М10). Больше: счётчики
 * считаются отдельным запросом, как раньше, чтобы не возить в процесс тысячи идентификаторов.
 */
const FOUND_FOR_COUNTS = 2000;

/**
 * Строки очереди и счётчики по статусам одной транзакцией (карточки статусов над списком, решение 0303). Счётчики в
 * пределах очереди, поиска, тега и остальных отборов, но без отбора по самому статусу: по карточке переходят на
 * соседний статус. В счётчики попадают только статусы, у которых есть строки.
 * С поиском (план HDT1, М10) текст ищется один раз: найденные id и их статусы дают счётчики, а строки страницы
 * берутся по этим id. Без Typesense поиск идёт по части текста темы и описания, и второй такой проход дорог.
 */
export async function queueRowsWithCountsTx(actor: StaffActor, input: QueueRowsInput): Promise<{ rows: QueueRecord[]; statusCounts: Partial<Record<TicketStatus, number>> }> {
  return withActor(actor, async (tx) => {
    // Поиск и линия общие для всех трёх запросов, отбор по статусу только у страницы.
    const scope = scopeWhere(actor, input);
    const countWhere = and(scope, filterWhere(input.filter, false));
    if (input.search) {
      const found = await tx
        .select({ ticketId: tickets.ticketId, status: tickets.status })
        .from(tickets)
        .where(countWhere)
        .limit(FOUND_FOR_COUNTS + 1);
      if (found.length <= FOUND_FOR_COUNTS) {
        const statusCounts: Partial<Record<TicketStatus, number>> = {};
        for (const row of found) statusCounts[row.status] = (statusCounts[row.status] ?? 0) + 1;
        const ids = found.map((row) => row.ticketId);
        const rows = ids.length === 0 ? [] : await queueRowsIn(tx, actor, input, sql`${tickets.ticketId} = any(${sql.param(ids)}::uuid[])`);
        return { rows, statusCounts };
      }
    }
    const rows = await queueRowsIn(tx, actor, input, scope);
    const counts = await tx
      .select({ status: tickets.status, n: sql<number>`count(*)::int` })
      .from(tickets)
      .where(countWhere)
      .groupBy(tickets.status);
    return { rows, statusCounts: Object.fromEntries(counts.map((row) => [row.status, row.n])) };
  });
}

/** scope: готовое условие вместо очереди, поиска и тега (найденные id, М10); отбор и ключ листания добавляются всегда. */
async function queueRowsIn(tx: Tx, actor: StaffActor, input: QueueRowsInput, scope?: SQL): Promise<QueueRecord[]> {
  const where = scope ?? scopeWhere(actor, input);
  const rows = await rowsAfter(input.sort, input.after, input.limit, async (after, limit) => {
    const query = tx
      .select({
        ticketId: tickets.ticketId,
        number: tickets.number,
        title: tickets.title,
        status: tickets.status,
        priority: tickets.priority,
        orgId: tickets.orgId,
        assigneeId: tickets.assigneeId,
        queue: tickets.queue,
        createdOn: tickets.createdOn,
        firstRespondedOn: tickets.firstRespondedOn,
        dueOn,
        snoozedUntil: tickets.snoozedUntil,
        snoozeReturnedOn: tickets.snoozeReturnedOn,
        sortKey: sortKeyOf(input.sort),
        clientWaitingSince: tickets.clientWaitingSince,
        aiHandoffReason: tickets.aiHandoffReason,
        closeRequestedOn: tickets.closeRequestedOn,
        source: tickets.source,
        breachedBefore: sql<boolean>`(${tickets.firstResponseBreachedOn} is not null or ${tickets.resolutionBreachedOn} is not null)`,
        boundOn: tickets.boundOn,
        aiHandoffOn: tickets.aiHandoffOn,
        mode: tickets.mode,
        liveSlaOn: tickets.liveSlaOn,
        callbackSlaOn: tickets.callbackSlaOn,
      })
      .from(tickets)
      .where(and(where, filterWhere(input.filter), after))
      .orderBy(...orderOf(input.sort))
      .limit(limit);
    // Листание по ключу смещения не несёт: далёкая страница стоит столько же, сколько первая.
    return input.after || input.offset <= 0 ? await query : await query.offset(input.offset);
  });
  // Теги строк той же транзакцией: страница очередей не открывает ради них ещё одну (бюджет транзакций, находка A3).
  const tags = input.withTags ? await ticketTagsTx(tx, rows.map((row) => row.ticketId)) : new Map<string, Tag[]>();
  return rows.map((row) => ({ ...row, tags: tags.get(row.ticketId) ?? [] }));
}

// --- Выгрузка очереди пачками и следующее обращение по ключу (план HDT1, М2 и М4) ---

/** Строка выгрузки: только поля файла и ключ листания, без темы и прочих полей экрана (решение 16). */
export type QueueExportRecord = Pick<QueueRecord, 'ticketId' | 'number' | 'priority' | 'status' | 'dueOn' | 'assigneeId' | 'orgId' | 'source' | 'queue' | 'createdOn' | 'sortKey'>;

/**
 * Сколько обращений в списке, но не больше cap: выгрузка до первой строки файла знает, будет ли он усечён и сколько
 * в нём строк. Подзапрос с пределом не считает всю таблицу, когда строк больше предела.
 */
export async function queueCountUpToTx(actor: StaffActor, scope: QueueScope, cap: number): Promise<number> {
  return withActor(actor, async (tx) => {
    const capped = tx.select({ one: sql`1`.as('one') }).from(tickets).where(and(scopeWhere(actor, scope), filterWhere(scope.filter))).limit(cap).as('capped');
    const [row] = await tx.select({ n: sql<number>`count(*)::int` }).from(capped);
    return row?.n ?? 0;
  });
}

/**
 * Пачка выгрузки после ключа (план HDT1, М2): своя короткая транзакция на каждую пачку, соединение пула не держится,
 * пока файл уходит сотруднику. Порядок тот же, что на экране; темы нет.
 */
export async function queueExportBatchTx(actor: StaffActor, input: QueueScope & { after?: QueueAfter; limit: number }): Promise<QueueExportRecord[]> {
  return withActor(actor, (tx) =>
    rowsAfter(input.sort, input.after, input.limit, (after, limit) =>
      tx
        .select({
          ticketId: tickets.ticketId,
          number: tickets.number,
          priority: tickets.priority,
          status: tickets.status,
          dueOn,
          assigneeId: tickets.assigneeId,
          orgId: tickets.orgId,
          source: tickets.source,
          queue: tickets.queue,
          createdOn: tickets.createdOn,
          sortKey: sortKeyOf(input.sort),
        })
        .from(tickets)
        .where(and(scopeWhere(actor, input), filterWhere(input.filter), after))
        .orderBy(...orderOf(input.sort))
        .limit(limit),
    ),
  );
}

/**
 * Следующее обращение списка после afterNumber (FR-AG-17; план HDT1, М4). Текущее в списке: следующая строка после
 * его ключа, одна строка по индексу сортировки без смещения. Текущего в списке уже нет (ответ увёл его из "Новых"):
 * первое другое с начала списка или после ключа страницы, с которой пришёл сотрудник. Нет такого: null.
 */
export async function nextInQueueTx(actor: StaffActor, input: QueueScope & { afterNumber: number; after?: QueueAfter }): Promise<number | null> {
  return withActor(actor, async (tx) => {
    const where = and(scopeWhere(actor, input), filterWhere(input.filter));
    const run = (after: SQL | undefined, limit: number) =>
      tx.select({ number: tickets.number }).from(tickets).where(and(where, after)).orderBy(...orderOf(input.sort)).limit(limit);
    const [current] = await tx
      .select({ ticketId: tickets.ticketId, key: sortKeyOf(input.sort) })
      .from(tickets)
      .where(and(where, eq(tickets.number, input.afterNumber)))
      .limit(1);
    if (current) return (await rowsAfter(input.sort, { key: current.key, ticketId: current.ticketId }, 1, run))[0]?.number ?? null;
    const rows = await rowsAfter(input.sort, input.after, 2, run);
    return rows.find((row) => row.number !== input.afterNumber)?.number ?? null;
  });
}

const OPEN_QUEUES = ['new', 'after_ai', 'l2', 'sales', 'waiting', 'development', 'breached'] as const;

/** Остаток в режиме разбора. Отбор в адресе влияет на переход, но не на число у названия очереди. */
export async function queueCountTx(actor: StaffActor, queue: QueueKey): Promise<number | null> {
  if (queue === 'all' || queue === 'ai_waiting') return null;
  const [row] = await withActor(actor, tx =>
    tx.select({ n: sql<number>`count(*)::int` }).from(tickets).where(queueWhere(queue, actor.userId, actor.staffRole)),
  );
  return row?.n ?? 0;
}

/**
 * Счётчики очередей (аудит 23.11.2026, находка P2). Считаются только открытые обращения (по частичному индексу) и
 * "Мои" (по индексу исполнителя): закрытые, которых в базе большинство, не просматриваются. У очереди "Все"
 * счётчика нет: её число равно размеру базы и работе сотрудника не помогает.
 */
export async function queueCountsTx(actor: StaffActor): Promise<Record<QueueKey, number | null>> {
  return withActor(actor, (tx) => queueCountsIn(tx, actor));
}

async function queueCountsIn(tx: Tx, actor: StaffActor): Promise<Record<QueueKey, number | null>> {
  {
    const [open] = await tx
      .select(
        Object.fromEntries(OPEN_QUEUES.map((key) => [key, sql<number>`count(*) filter (where ${queueCondition(key)})::int`])) as Record<
          (typeof OPEN_QUEUES)[number],
          SQL<number>
        >,
      )
      .from(tickets)
      .where(availableWhere(actor.staffRole));
    const [mine] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(tickets)
      .where(queueWhere('mine', actor.userId, actor.staffRole));
    // "AI ответил, клиент молчит" без счётчика (решение 19): это не работа сотрудника.
    return { new: open?.new ?? 0, after_ai: open?.after_ai ?? 0, ai_waiting: null, l2: open?.l2 ?? 0, sales: open?.sales ?? 0, waiting: open?.waiting ?? 0, development: open?.development ?? 0, breached: open?.breached ?? 0, mine: mine?.n ?? 0, all: null };
  }
}

/**
 * Боковая панель страницы очередей одной транзакцией: счётчики, сохранённые фильтры и число "Неопознанных"
 * (аудит 23.11.2026, находка A3). Раньше это были три транзакции и три соединения пула на каждый просмотр.
 */
export async function queueSidebarTx(actor: StaffActor): Promise<{ counts: Record<QueueKey, number | null>; filters: SavedFilter[]; unidentified: number }> {
  return withActor(actor, async (tx) => {
    const counts = await queueCountsIn(tx, actor);
    const filters = await listFiltersIn(tx, actor);
    const [row] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(tickets)
      .where(UNIDENTIFIED_OPEN);
    return { counts, filters, unidentified: row?.n ?? 0 };
  });
}

// --- Сохранённые фильтры (FR-AG-14, UX-A-09) ---

export type SavedFilter = { filterId: string; name: string; query: SavedQuery; isShared: boolean; shareRole?: string; isMine: boolean };

export async function listFiltersTx(actor: StaffActor): Promise<SavedFilter[]> {
  return withActor(actor, (tx) => listFiltersIn(tx, actor));
}

async function listFiltersIn(tx: Tx, actor: StaffActor): Promise<SavedFilter[]> {
  const rows = await tx.select().from(savedFilters).orderBy(asc(savedFilters.name), asc(savedFilters.filterId));
  return rows.map((row) => ({ filterId: row.filterId, name: row.name, query: row.query, isShared: row.isShared, ...(row.shareRole ? { shareRole: row.shareRole } : {}), isMine: row.ownerId === actor.userId }));
}

export async function saveFilterTx(actor: StaffActor, input: { name: string; query: SavedQuery; isShared: boolean; shareRole?: string }): Promise<string> {
  const [row] = await withActor(actor, (tx) =>
    tx.insert(savedFilters).values({ ownerId: actor.userId, ...input }).returning({ filterId: savedFilters.filterId }),
  );
  if (!row) throw new Error('hdt: фильтр не сохранён');
  return row.filterId;
}

/**
 * Переименовывает только свой список (план UX8, решение 4): чужой и несуществующий неразличимы (not_found). Название
 * не статус и не права: запись в журнал аудита не нужна (правило CLAUDE.md, проверка audit-required).
 */
export async function renameFilterTx(actor: StaffActor, input: { filterId: string; name: string }): Promise<void> {
  const renamed = await withActor(actor, (tx) =>
    tx
      .update(savedFilters)
      .set({ name: input.name })
      .where(and(eq(savedFilters.filterId, input.filterId), eq(savedFilters.ownerId, actor.userId)))
      .returning({ filterId: savedFilters.filterId }),
  );
  if (renamed.length === 0) throw new HdtError('not_found');
}

/** Удаляет только свой фильтр: чужой и несуществующий неразличимы (not_found). */
export async function deleteFilterTx(actor: StaffActor, filterId: string): Promise<void> {
  const deleted = await withActor(actor, (tx) =>
    tx.delete(savedFilters).where(and(eq(savedFilters.filterId, filterId), eq(savedFilters.ownerId, actor.userId))).returning({ filterId: savedFilters.filterId }),
  );
  if (deleted.length === 0) throw new HdtError('not_found');
}

// --- Благодарности, не открывшие обращение (FR-TK-14, план M3, задача 13) ---

export const THANKS_PAGE_SIZE = 50;

/**
 * Сообщения клиентов-благодарностей, новые первыми, на одну строку больше страницы. after: ключ последней строки
 * прошлой страницы, время в микросекундах эпохи и идентификатор сообщения (HDT2, М24): без смещения, время из базы без
 * потери микросекунд.
 */
export async function thanksRowsTx(actor: StaffActor, after?: { micros: string; messageId: string }, q?: string, orgIds: string[] = []): Promise<{ number: number; orgId: string; body: string; createdOn: Date; key: string }[]> {
  const at = after ? sql`(timestamptz 'epoch' + ${after.micros}::bigint * interval '1 microsecond')` : null;
  return withActor(actor, (tx) =>
    tx
      .select({
        number: tickets.number,
        orgId: tickets.orgId,
        body: ticketMessages.body,
        createdOn: ticketMessages.createdOn,
        key: sql<string>`(extract(epoch from ${ticketMessages.createdOn}) * 1000000)::bigint::text || '.' || ${ticketMessages.messageId}::text`,
      })
      .from(ticketMessages)
      .innerJoin(tickets, eq(tickets.ticketId, ticketMessages.ticketId))
      // Благодарность, которую модель не подтвердила и обращение открыто заново (план M5b, задача 9), в списке нет.
      .where(
        and(
          eq(ticketMessages.isThanks, true),
          q ? or(searchText(ticketMessages.body,q),searchText(sql`'SUP-' || ${tickets.number}::text`,q,'literal'),inArray(tickets.orgId,orgIds)) : undefined,
          sql`not exists (select 1 from hdt_ticket_events e where e.ticket_id = ${ticketMessages.ticketId} and e.kind = 'status' and e.payload ->> 'reason' = 'ai_thanks' and e.payload ->> 'messageId' = ${ticketMessages.messageId}::text)`,
          at && after ? sql`${ticketMessages.createdOn} <= ${at} and (${ticketMessages.createdOn} < ${at} or ${ticketMessages.messageId} < ${after.messageId}::uuid)` : undefined,
        ),
      )
      .orderBy(desc(ticketMessages.createdOn), desc(ticketMessages.messageId))
      .limit(THANKS_PAGE_SIZE + 1),
  );
}

/** Скрытые столбцы очереди сотрудника (MR12, решение 0509). Строки нет: скрытых нет. Читается только своя строка. */
export async function queueViewTx(actor: StaffActor): Promise<string[]> {
  const [row] = await withActor(actor, (tx) => tx.select({ hidden: queueViews.hiddenColumns }).from(queueViews).where(eq(queueViews.ownerId, actor.userId)));
  return row?.hidden ?? [];
}

/** Сохраняет скрытые столбцы своей очереди. Вид таблицы не статус и не права: запись в журнал аудита не нужна. */
export async function saveQueueViewTx(actor: StaffActor, hidden: string[]): Promise<void> {
  await withActor(actor, (tx) =>
    tx.insert(queueViews).values({ ownerId: actor.userId, hiddenColumns: hidden }).onConflictDoUpdate({ target: queueViews.ownerId, set: { hiddenColumns: hidden } }),
  );
}
