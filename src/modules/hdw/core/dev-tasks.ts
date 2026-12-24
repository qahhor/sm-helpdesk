import 'server-only';
import { and, asc, desc, eq, inArray, isNotNull, lt, ne, or, type SQL, sql } from 'drizzle-orm';
import type { Tx } from '@/db/client';
import { containsText } from '@/db/contains';
import { searchText } from '@/db/search';
import type { StaffActor } from '@/db/with-actor';
import { writeAudit } from '@/modules/hdc/api';
import { lineLeads } from '@/modules/hdu/api/recipients';
import { problemDevTaskChangedTx } from '@/modules/hdp/api/dev-task';
import { devTaskClosedTx, ticketNumbersTx } from '@/modules/hdt/api/dev-tasks';
import { HdwError } from '../error';
import { DEV_TASK_CLOSED, type DEV_TASK_SCOPES, type DEV_TASK_STATES, type DevTaskStatus, type DevTrackerKind } from '../pref';
import { devTaskLinks, devTasks } from '../schema';
import { ideaDevTaskClosedTx } from './idea-hook';

// Модуль hdw, слой core: задачи разработки и привязки обращений и идей (ТЗ 7.9, FR-DEV-02, 05, 06, FR-IDEA-12; план M8,
// задача 7; план M7, задача 9).
// Работает в транзакции вызывающего: сотрудника (передача, отвязка, ручная смена статуса) или системы (вебхук и
// опрос таск-менеджера). Обращение меняет модуль hdt своими функциями, здесь только таблицы hdw_dev_*.

export type DevTask = {
  devTaskId: string;
  tracker: DevTrackerKind;
  /** Номер задачи в таск-менеджере. */
  externalId: string;
  url: string;
  /** Пусто: задача найдена по номеру через API, названия API не отдаёт. */
  title: string;
  status: DevTaskStatus;
  version: string | null;
  syncedOn: Date | null;
  /** Когда ушло напоминание о закрытии. Пусто: не уходило или задачу открыли снова. */
  closedNotifiedOn: Date | null;
};

const columns = {
  devTaskId: devTasks.devTaskId,
  tracker: devTasks.tracker,
  externalId: devTasks.externalId,
  url: devTasks.url,
  title: devTasks.title,
  status: devTasks.status,
  version: devTasks.version,
  syncedOn: devTasks.syncedOn,
  closedNotifiedOn: devTasks.closedNotifiedOn,
};

const isClosed = (status: DevTaskStatus): boolean => DEV_TASK_CLOSED.includes(status);

export type CloseLeads = { l1: readonly string[]; l2: readonly string[] };
/**
 * Руководители линий для напоминания о закрытой задаче: читаются до транзакции и только для закрывающего статуса
 * (HDT2, К13). Таблица сотрудников закрыта для hub_app, внутри транзакции её чтение держало бы два соединения.
 */
export async function closeLeadsFor(status: DevTaskStatus): Promise<CloseLeads> {
  if (!isClosed(status)) return { l1: [], l2: [] };
  const [l1, l2] = await Promise.all([lineLeads('l1'), lineLeads('l2')]);
  return { l1, l2 };
}

/** Задача по номеру без учёта регистра (индекс hdw_dev_tasks_u1). */
export async function devTaskByRefTx(tx: Tx, tracker: DevTrackerKind, ref: string): Promise<DevTask | null> {
  const [row] = await tx
    .select(columns)
    .from(devTasks)
    .where(and(eq(devTasks.tracker, tracker), sql`lower(${devTasks.externalId}) = ${ref.toLowerCase()}`))
    .limit(1);
  return row ?? null;
}

// Привязка и закрытие ждут друг друга по одному ключу. У product есть право читать задачу
// и привязывать идею, но FOR UPDATE скрывает такую строку по политике изменения статуса.
async function lockTaskRefTx(tx: Tx, tracker: DevTrackerKind, ref: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`hdw.dev_task:${tracker}:${ref.toLowerCase()}`}))`);
}

/** Задача по идентификатору с блокировкой строки: смена статуса идёт по одной. */
export async function lockDevTaskTx(tx: Tx, devTaskId: string): Promise<DevTask | null> {
  const found = await devTaskTx(tx, devTaskId);
  if (!found) return null;
  await lockTaskRefTx(tx, found.tracker, found.externalId);
  const [row] = await tx.select(columns).from(devTasks).where(eq(devTasks.devTaskId, devTaskId)).limit(1).for('update');
  return row ?? null;
}

export type LinkInput = { expectedId?: string; tracker: DevTrackerKind; externalId: string; url: string; title: string; status?: DevTaskStatus; version?: string | null };

/**
 * Задача с этим номером; задачи нет: она создаётся (FR-DEV-06). У существующей задачи адрес и название не меняются.
 * Создание задачи с одним номером идёт по одному под блокировкой транзакции. Закрытая задача: task_closed (напоминание
 * по ней уже ушло, новая привязка осталась бы без него).
 */
async function openTaskForLinkTx(tx: Tx, input: LinkInput): Promise<{ task: DevTask; created: boolean }> {
  await lockTaskRefTx(tx, input.tracker, input.externalId);
  let task = await devTaskByRefTx(tx, input.tracker, input.externalId);
  if (input.expectedId && task?.devTaskId !== input.expectedId) throw new HdwError('not_found');
  const created = task === null;
  if (!task) {
    const [row] = await tx
      .insert(devTasks)
      .values({
        tracker: input.tracker,
        externalId: input.externalId,
        url: input.url,
        title: input.title,
        status: input.status ?? 'todo',
        version: input.version ?? null,
        // Задача из API сверена с таск-менеджером только что: опрос вернётся к ней через 15 минут.
        ...(input.tracker === 'smartup' ? { syncedOn: sql`now()` } : {}),
      })
      .returning(columns);
    if (!row) throw new Error('hdw: задача разработки не сохранена');
    task = row;
  }
  if (isClosed(task.status)) throw new HdwError('task_closed');
  return { task, created };
}

/**
 * Привязать обращение к задаче с этим номером; задачи нет: она создаётся (FR-DEV-06). Отказы: already_linked (у
 * обращения уже есть задача), task_closed. Строку обращения вызывающий уже заблокировал.
 */
export async function linkTicketTx(tx: Tx, ticket: { ticketId: string; orgId: string }, input: LinkInput): Promise<{ task: DevTask; created: boolean }> {
  const [linked] = await tx.select({ linkId: devTaskLinks.linkId }).from(devTaskLinks).where(eq(devTaskLinks.ticketId, ticket.ticketId)).limit(1);
  if (linked) throw new HdwError('already_linked');
  const { task, created } = await openTaskForLinkTx(tx, input);
  await tx.insert(devTaskLinks).values({ orgId: ticket.orgId, devTaskId: task.devTaskId, ticketId: ticket.ticketId });
  return { task, created };
}

/**
 * Привязать идею к задаче (ТЗ FR-IDEA-12, FR-DEV-06; план M7, решение 18). Строка без организации: идея общая для
 * клиентов всех организаций. У идеи одна задача: already_linked. Строку идеи вызывающий (модуль hdi) уже заблокировал,
 * привязку ставит только product или admin (политика hdw_dev_task_links_moderator_insert, миграция 0082).
 */
export async function linkIdeaTx(tx: Tx, ideaId: string, input: LinkInput): Promise<{ task: DevTask; created: boolean }> {
  const [linked] = await tx.select({ linkId: devTaskLinks.linkId }).from(devTaskLinks).where(eq(devTaskLinks.ideaId, ideaId)).limit(1);
  if (linked) throw new HdwError('already_linked');
  const { task, created } = await openTaskForLinkTx(tx, input);
  await tx.insert(devTaskLinks).values({ orgId: null, devTaskId: task.devTaskId, ideaId });
  return { task, created };
}

/**
 * Привязать известную проблему к задаче (ТЗ FR-KP-11, FR-DEV-06; план M5c, решение 25). Строка без организации:
 * проблема общая для клиентов всех организаций. У проблемы одна задача: already_linked. Строку проблемы вызывающий
 * уже заблокировал, привязку ставят те, кто ведёт проблемы (политика hdw_dev_task_links_problem_insert, миграция 0105).
 */
export async function linkProblemTx(tx: Tx, problemId: string, input: LinkInput): Promise<{ task: DevTask; created: boolean }> {
  const [linked] = await tx.select({ linkId: devTaskLinks.linkId }).from(devTaskLinks).where(eq(devTaskLinks.knownProblemId, problemId)).limit(1);
  if (linked) throw new HdwError('already_linked');
  const { task, created } = await openTaskForLinkTx(tx, input);
  await tx.insert(devTaskLinks).values({ orgId: null, devTaskId: task.devTaskId, knownProblemId: problemId });
  return { task, created };
}

/** Снять привязку проблемы. Возвращает задачу, к которой она была привязана; привязки нет: null. */
export async function unlinkProblemTx(tx: Tx, problemId: string): Promise<DevTask | null> {
  const [removed] = await tx.delete(devTaskLinks).where(eq(devTaskLinks.knownProblemId, problemId)).returning({ devTaskId: devTaskLinks.devTaskId });
  if (!removed) return null;
  const [task] = await tx.select(columns).from(devTasks).where(eq(devTasks.devTaskId, removed.devTaskId)).limit(1);
  return task ?? null;
}

/** Задача разработки известной проблемы. Привязки нет: null. */
export async function devTaskOfProblemTx(tx: Tx, problemId: string): Promise<DevTask | null> {
  const [row] = await tx.select(columns).from(devTaskLinks).innerJoin(devTasks, eq(devTasks.devTaskId, devTaskLinks.devTaskId)).where(eq(devTaskLinks.knownProblemId, problemId)).limit(1);
  return row ?? null;
}

/** Задача разработки идеи. Привязки нет: null. */
export async function devTaskOfIdeaTx(tx: Tx, ideaId: string): Promise<DevTask | null> {
  const [row] = await tx.select(columns).from(devTaskLinks).innerJoin(devTasks, eq(devTasks.devTaskId, devTaskLinks.devTaskId)).where(eq(devTaskLinks.ideaId, ideaId)).limit(1);
  return row ?? null;
}

/** Снять привязку обращения. Возвращает задачу, к которой оно было привязано; привязки нет: null. */
export async function unlinkTicketTx(tx: Tx, ticketId: string): Promise<DevTask | null> {
  const [removed] = await tx.delete(devTaskLinks).where(eq(devTaskLinks.ticketId, ticketId)).returning({ devTaskId: devTaskLinks.devTaskId });
  if (!removed) return null;
  const [task] = await tx.select(columns).from(devTasks).where(eq(devTasks.devTaskId, removed.devTaskId)).limit(1);
  return task ?? null;
}

/** Задача обращения и номера других обращений, привязанных к ней же. Привязки нет: null. */
export async function devTaskOfTicketTx(tx: Tx, ticketId: string): Promise<{ task: DevTask; otherTickets: number[] } | null> {
  const [row] = await tx
    .select(columns)
    .from(devTaskLinks)
    .innerJoin(devTasks, eq(devTasks.devTaskId, devTaskLinks.devTaskId))
    .where(eq(devTaskLinks.ticketId, ticketId))
    .limit(1);
  if (!row) return null;
  const others = await tx
    .select({ ticketId: devTaskLinks.ticketId })
    .from(devTaskLinks)
    .where(and(eq(devTaskLinks.devTaskId, row.devTaskId), ne(devTaskLinks.ticketId, ticketId), isNotNull(devTaskLinks.ticketId)))
    .orderBy(asc(devTaskLinks.linkId))
    .limit(OTHER_TICKETS_MAX);
  const numbers = await ticketNumbersTx(tx, others.flatMap((item) => (item.ticketId ? [item.ticketId] : [])));
  return { task: row, otherTickets: [...numbers.values()].sort((a, b) => a - b) };
}

/** Больше стольких "также привязаны" блок на странице обращения не показывает. */
const OTHER_TICKETS_MAX = 50;

/** synced: момент сверки с таск-менеджером (вебхук, опрос). У ручной смены статуса его нет. */
export type StatusChange = { status: DevTaskStatus; version?: string | null; url?: string; synced?: Date };

/**
 * Записать статус задачи, пришедший от сотрудника (ручной режим) или из таск-менеджера (вебхук, опрос). Строку задачи
 * вызывающий заблокировал. Изменение пишется в журнал аудита. Когда задача стала закрытой (done, cancelled), один раз
 * на закрытие (closed_notified_on) каждому привязанному обращению "В разработке" уходит напоминание исполнителю;
 * статус обращений не меняется (FR-DEV-05). Задачу открыли снова: отметка снимается, следующее закрытие напомнит
 * опять. Повтор того же статуса ничего не меняет и не напоминает. Возвращает число напоминаний.
 */
export async function applyDevTaskStatusTx(tx: Tx, task: DevTask, change: StatusChange, actor: StaffActor | null, leads: CloseLeads): Promise<{ changed: boolean; reminded: number }> {
  const version = change.version === undefined ? task.version : change.version;
  const url = change.url ?? task.url;
  const changed = task.status !== change.status || task.version !== version || task.url !== url;
  const closed = isClosed(change.status);
  const updated = await tx
    .update(devTasks)
    .set({
      status: change.status,
      version,
      url,
      ...(change.synced ? { syncedOn: change.synced } : {}),
      // Напоминание одно на закрытие: строка заблокирована, отметка ставится вместе со статусом.
      closedNotifiedOn: closed ? sql`coalesce(${devTasks.closedNotifiedOn}, now())` : null,
    })
    .where(eq(devTasks.devTaskId, task.devTaskId))
    .returning({ devTaskId: devTasks.devTaskId });
  if (updated.length === 0) throw new HdwError('not_found');
  if (changed)
    await writeAudit(tx, {
      action: 'devtask.status_changed',
      objectType: 'dev_task',
      objectId: task.devTaskId,
      diff: { from: task.status, to: change.status, ...(version && version !== task.version ? { version } : {}) },
    });
  const links = await tx.select({ ticketId: devTaskLinks.ticketId, ideaId: devTaskLinks.ideaId, knownProblemId: devTaskLinks.knownProblemId }).from(devTaskLinks).where(eq(devTaskLinks.devTaskId, task.devTaskId));
  // Известные проблемы этой задачи (план M5c, решение 25): при любой смене статуса или версии владельцу проблемы
  // уведомление "обновите статус проблемы"; клиентам ничего, статус проблемы не меняется.
  const problemIds = links.flatMap((link) => (link.knownProblemId ? [link.knownProblemId] : []));
  const problemsNotified = changed && problemIds.length > 0 ? await problemDevTaskChangedTx(tx, problemIds, { ref: task.externalId, status: change.status, version }, actor?.userId ?? null) : 0;
  if (!closed || task.closedNotifiedOn !== null) return { changed, reminded: problemsNotified };
  const closedTask = { ref: task.externalId, status: change.status, version };
  const reminded = await devTaskClosedTx(tx, links.flatMap((link) => (link.ticketId ? [link.ticketId] : [])), closedTask, actor, leads);
  // Идеи этой задачи (план M7, решение 18): статус идеи не меняется, модуль идей уведомляет роль product.
  const ideaIds = links.flatMap((link) => (link.ideaId ? [link.ideaId] : []));
  const ideasNotified = ideaIds.length > 0 ? await ideaDevTaskClosedTx(tx, ideaIds, closedTask) : 0;
  return { changed, reminded: reminded + ideasNotified + problemsNotified };
}

// --- Список задач (HDW1, часть Е; решение 0580) ---

export type DevTaskListItem = Omit<DevTask, 'closedNotifiedOn'> & {
  modifiedOn: Date;
  /** Привязанных обращений, идей и известных проблем. */
  tickets: number;
  ideas: number;
  problems: number;
};
export type DevTaskFilter = {
  original?: boolean;
  state: (typeof DEV_TASK_STATES)[number]; query: string | null; cursor: string | null;
  scope?: (typeof DEV_TASK_SCOPES)[number]; tracker?: DevTrackerKind;
  ticketId?: string; problemId?: string;
};

// Для подзапроса указываем имя внешней таблицы явно, иначе колонка сравнивалась бы сама с собой.
const linked = (condition: SQL) => sql`exists (select 1 from hdw_dev_task_links l where l.dev_task_id = hdw_dev_tasks.dev_task_id and ${condition})`;
const linkConditions = {
  tickets: linked(sql`l.ticket_id is not null`),
  problems: linked(sql`l.known_problem_id is not null`),
  ideas: linked(sql`l.idea_id is not null`),
  none: sql`not ${linked(sql`true`)}`,
};

function taskMatch(filter: DevTaskFilter) {
  const words = [...new Set(filter.query?.split(/\s+/).filter(Boolean) ?? [])];
  const text = words.length ? and(...words.map((word) => or(searchText(devTasks.title, word, filter.original ? 'literal' : 'text'),
    containsText(devTasks.externalId, word), containsText(devTasks.version, word)))) : undefined;
  return and(
    filter.tracker ? eq(devTasks.tracker, filter.tracker) : undefined,
    filter.scope ? linkConditions[filter.scope] : undefined,
    or(text, filter.ticketId ? linked(sql`l.ticket_id = ${filter.ticketId}`) : undefined,
      filter.problemId ? linked(sql`l.known_problem_id = ${filter.problemId}`) : undefined),
  );
}

export async function devTaskCountsTx(tx: Tx, filter: DevTaskFilter) {
  const counts: Record<DevTaskStatus, number> = { todo: 0, in_progress: 0, done: 0, cancelled: 0 };
  const groups = await tx.select({ status: devTasks.status, count: sql<number>`count(*)::int` }).from(devTasks).where(taskMatch(filter)).groupBy(devTasks.status);
  for (const row of groups) counts[row.status] = row.count;
  return counts;
}

export async function devTaskTx(tx: Tx, id: string) {
  const [task] = await tx.select(columns).from(devTasks).where(eq(devTasks.devTaskId, id)).limit(1);
  return task ?? null;
}

export function deskLinksTx(tx: Tx, id: string, after?: string) {
  return tx.select({ id: devTaskLinks.linkId, ticketId: devTaskLinks.ticketId, problemId: devTaskLinks.knownProblemId })
    .from(devTaskLinks).where(and(eq(devTaskLinks.devTaskId, id), or(isNotNull(devTaskLinks.ticketId), isNotNull(devTaskLinks.knownProblemId)),
      after ? lt(devTaskLinks.linkId, after) : undefined))
    .orderBy(desc(devTaskLinks.linkId)).limit(DESK_LINKS_PAGE + 1);
}

export const DESK_LINKS_PAGE = 12;

export async function sourceTasksTx(tx: Tx, ticketIds: string[], problemIds: string[]) {
  if (!ticketIds.length && !problemIds.length) return new Map<string, string>();
  const rows = await tx.select({ ticket: devTaskLinks.ticketId, problem: devTaskLinks.knownProblemId, ref: devTasks.externalId })
    .from(devTaskLinks).innerJoin(devTasks, eq(devTasks.devTaskId, devTaskLinks.devTaskId))
    .where(or(inArray(devTaskLinks.ticketId, ticketIds), inArray(devTaskLinks.knownProblemId, problemIds)));
  return new Map(rows.map((row) => [row.ticket ?? row.problem!, row.ref]));
}

/**
 * Страница списка задач: открытые сверху, затем недавно изменённые, при равенстве по идентификатору. Все три ключа
 * идут по убыванию, поэтому курсор (идентификатор последней строки) сравнивается одной строкой значений и не теряет
 * задачи с одинаковым временем. Поиск по части номера или названия задачи без учёта регистра, знаки шаблона ищутся
 * как есть.
 * Работает в транзакции сотрудника: читать задачи и привязки может любой сотрудник (политики *_internal_select).
 */
export async function listDevTasksTx(tx: Tx, filter: DevTaskFilter, limit: number): Promise<{ items: DevTaskListItem[]; nextCursor: string | null }> {
  const exact = filter.query ? sql`lower(${devTasks.externalId}) = lower(${filter.query})` : sql`false`;
  const exactCursor = filter.query ? sql`lower(c.external_id) = lower(${filter.query})` : sql`false`;
  const open = sql`(${devTasks.status} not in (${sql.join(DEV_TASK_CLOSED.map((status) => sql`${status}`), sql`, `)}))`;
  const count = (linked: ReturnType<typeof sql>) => sql<number>`(select count(*)::int from hdw_dev_task_links l where l.dev_task_id = hdw_dev_tasks.dev_task_id and ${linked} is not null)`;
  // Внешняя колонка названа с таблицей: drizzle пишет колонку одной таблицы без имени, и в подзапросе она сравнивалась бы сама с собой.
  const rows = await tx
    .select({ ...columns, modifiedOn: devTasks.modifiedOn, tickets: count(sql`l.ticket_id`), ideas: count(sql`l.idea_id`), problems: count(sql`l.known_problem_id`) })
    .from(devTasks)
    .where(
      and(
        filter.state === 'open' ? sql`${open}` : filter.state === 'closed' ? sql`not ${open}` : filter.state === 'all' ? undefined : eq(devTasks.status, filter.state),
        taskMatch(filter),
        filter.cursor
          ? sql`(${exact}, ${open}, ${devTasks.modifiedOn}, ${devTasks.devTaskId}) < (select ${exactCursor}, (c.status not in (${sql.join(DEV_TASK_CLOSED.map((status) => sql`${status}`), sql`, `)})), c.modified_on, c.dev_task_id from hdw_dev_tasks c where c.dev_task_id = ${filter.cursor})`
          : undefined,
      ),
    )
    .orderBy(...(filter.query ? [desc(exact)] : []), sql`${open} desc`, sql`${devTasks.modifiedOn} desc`, sql`${devTasks.devTaskId} desc`)
    .limit(limit + 1);
  const page = rows.slice(0, limit).map(({ closedNotifiedOn: _closedNotifiedOn, ...row }) => {
    void _closedNotifiedOn;
    return row;
  });
  return { items: page, nextCursor: rows.length > limit ? (page.at(-1)?.devTaskId ?? null) : null };
}
