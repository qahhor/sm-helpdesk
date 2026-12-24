import 'server-only';
import { channel } from 'node:diagnostics_channel';
import { findOrgIds, findUserIds, listAssignableStaff, namesOf, orgSummaries, type StaffContext } from '@/modules/hdu/api';
import { isActiveModule, type Tag } from '@/modules/hdr/api';
import { loadSlaConfigForRequest } from '@/modules/hdr/api';
import { calendarFor, type SlaPhase, shownSlaStart, slaPhase } from '../core/sla';
import { deleteFilterTx, listFiltersTx, nextInQueueTx, type QueueAfter, type QueueKey, type QueueSearch, queueCountTx, queueCountsTx, queueSidebarTx, type QueueFilter, queueRowsTx, queueRowsWithCountsTx, renameFilterTx, type SavedFilter, saveFilterTx, THANKS_PAGE_SIZE, thanksRowsTx } from '../core/agent-queues';
import { staffTextSearch } from '../core/text-search';
export type { ChannelIcon } from '../channel-icon';
import { assertCanWrite, assignTx, closeOnRequestTx, setModuleTx, setPriorityTx, setStatusTx, setTypeTx, snoozeTx, takeTx } from '../core/agent-actions';
import { HdtError, isHdtError } from '../error';
import { assignInput, closeOnRequestInput, moduleInput, numberInput, parseInput, priorityInput, queueInput, renameFilterInput, savedFilterInput, snoozeInput, statusInput, thanksInput, typeInput, nextInput } from '../input';
import { CALM_STATUSES } from '../pref';
import { type AiHandoffReason, type Priority, type Queue, type TicketSource, type TicketStatus } from '../pref';
import { workingMinutesBetween } from '../sla';
import { parseSearch } from '../util';
import * as z from 'zod';
import { wakeAutomation } from '@/modules/hdc/api';
import { wakeOutbox } from '@/modules/hdn/api/outbox';

// Модуль hdt, слой api: рабочее место сотрудника (план M3). Контекст сотрудника строит requireStaffActor:
// клиент и посетитель сюда не попадают. Читают все роли сотрудников, пишут все, кроме product (миграция 0021).

export const QUEUE_PAGE_SIZE = 50;

// В профиль поиска передаём только название этапа и длительность.
const queueStages = channel('hdt.queue.stage');

/** Срок был нарушен (решение 0318): у открытого обращения есть отметка нарушения, а текущий срок ещё не наступил. */
export function wasBreached(status: TicketStatus, breachedBefore: boolean, dueOn: Date | null, now: Date): boolean {
  if (!breachedBefore || status === 'resolved' || status === 'closed') return false;
  return dueOn === null || dueOn.getTime() > now.getTime();
}

export type QueueRow = {
  number: number;
  title: string;
  status: TicketStatus;
  priority: Priority;
  orgName: string;
  assigneeId: string | null;
  assigneeName: string | null;
  line: Queue;
  dueOn: Date | null;
  slaPhase: SlaPhase;
  /** Рабочих минут до срока; у нарушенного 0. */
  minutesLeft: number | null;
  /** Отсчёт срока приоритета: подпись "раб. ч" только у рабочего времени (аудит 06.12.2026, С10). */
  slaClock: 'business' | '24x7';
  /** Срок наступил (аудит 06.12.2026, С1): ночью до срока в начале дня рабочих минут тоже 0, но срок не нарушен. */
  overdue: boolean;
  snoozedUntil: Date | null;
  /** Вернулось из отложенных, и сотрудник с ним ещё ничего не сделал (FR-AG-13). */
  snoozeReturned: boolean;
  clientWaitingSince: Date | null;
  /** Причина передачи помощником: показывается в очереди "После AI" (FR-AG-19). */
  aiHandoffReason: AiHandoffReason | null;
  /** Клиент попросил закрыть (решение 0317): пометка в строке очереди. */
  closeRequested: boolean;
  /** Канал обращения (план U2, шаг U2-11а): подпись "организация · канал" под темой. */
  source: TicketSource;
  /**
   * Срок уже был нарушен, а текущий ещё не наступил (аудит 06.12.2026, С3, решение 0318): после понижения приоритета
   * значок пишет "срок был нарушен" рядом с новым сроком, как его считают отчёт и очередь "Срок нарушен".
   */
  wasBreached: boolean;
  /** Теги обращения в порядке постановки (FR-AUTO-13). Клиенту не показываются нигде. */
  tags: Tag[];
};

/** Строка поиска: номер и текст как у клиента, плюс организации по названию и ИНН и авторы по имени и адресу. */
export async function searchOf(ctx: StaffContext, q: string | undefined, original = false): Promise<(QueueSearch & { truncated: boolean }) | 'too_short' | undefined> {
  if (!q) return undefined;
  const parsed = parseSearch(q);
  // Текст короче трёх знаков не ищется (аудит 23.11.2026, находка P9): ни по обращениям, ни по организациям и людям.
  if (parsed.tooShort) return 'too_short';
  // Текст ищет Typesense (план W6, задача 5): опечатки, свёртка письменности, переписка и заметки. При сбое ограничение видит сотрудник.
  const [orgIds, authorIds, found] = parsed.text
    ? await Promise.all([findOrgIds(ctx, parsed.text, original), findUserIds(ctx, parsed.text, original), original ? null : staffTextSearch(ctx.actor, parsed.text)])
    : [[], [], null];
  return { number: parsed.number, text: parsed.text, ...(original && { original }), ...(found ? { textIds: found.ids, completeInSql: found.truncated } : {}), orgIds, authorIds, truncated: false };
}

/**
 * Ключ листания из адреса (план HDT1, М4): "значение_ticketId", значение "-" значит "значения сортировки нет" (срок
 * или ожидание клиента пусты, такие строки идут последними). Вид ключа уже проверила схема входа.
 */
function afterOf(cursor: string | undefined): QueueAfter | undefined {
  if (!cursor) return undefined;
  const [key, ticketId] = cursor.split('_') as [string, string | undefined];
  return ticketId ? { key: key === '-' ? null : key, ticketId } : undefined;
}

const cursorOf = (row: { sortKey: string | null; ticketId: string }) => `${row.sortKey ?? '-'}_${row.ticketId}`;

/**
 * Отбор очереди из входа: исполнитель "me" берётся из актора, а не из адреса; "none" значит без исполнителя.
 * Организация сужает видимое сотруднику под RLS (план UX8, решение 4): права и идентичность по-прежнему из актора.
 */
export function queueFilterOf(ctx: StaffContext, data: { priority?: QueueFilter['priority']; status?: QueueFilter['status']; assignee?: string; channel?: QueueFilter['source']; org?: string }): QueueFilter {
  return {
    ...(data.priority ? { priority: data.priority } : {}),
    ...(data.status ? { status: data.status } : {}),
    ...(data.assignee ? { assigneeId: data.assignee === 'me' ? ctx.actor.userId : data.assignee === 'none' ? null : data.assignee } : {}),
    ...(data.channel ? { source: data.channel } : {}),
    ...(data.org ? { orgId: data.org } : {}),
  };
}

export type QueueList = {
  items: QueueRow[];
  hasMore: boolean;
  nextCursor: string | null;
  /** Для палитры, если за страницей осталась ровно одна строка. */
  onlyRemainingNumber?: number;
  searchTooShort: boolean;
  searchTruncated: boolean;
  searchBasic?: boolean;
  /** Число обращений по статусам в пределах очереди и отбора без статуса (карточки статусов); null, если не просили. */
  statusCounts: Partial<Record<TicketStatus, number>> | null;
};

/**
 * Очередь (FR-AG-01), по умолчанию по ближайшему сроку; поиск (FR-AG-10); отбор по приоритету, статусу, исполнителю и
 * каналу (UX-A-09, решение 0303); по 50 строк. statusCounts: счётчики статусов той же транзакцией.
 */
export async function listQueue(ctx: StaffContext, input: unknown, options: { statusCounts?: boolean; original?: boolean; lookahead?: boolean } = {}): Promise<QueueList> {
  const data = parseInput(queueInput, input ?? {});
  const trace = queueStages.hasSubscribers;
  const searchStarted = trace ? performance.now() : 0;
  const search = await searchOf(ctx, data.q, options.original);
  if (trace) queueStages.publish({ stage: 'searchOf', ms: performance.now() - searchStarted });
  if (search === 'too_short') return { items: [], hasMore: false, nextCursor: null, searchTooShort: true, searchTruncated: false, statusCounts: null };
  // Ключ листания у всех сортировок (решение 0040, пункт 5; план HDT1, М4): значение сортировки и ticket_id
  // последней строки. Далёкая страница по ключу стоит столько же, сколько первая; номер страницы остаётся для ссылок.
  const after = afterOf(data.after);
  const query = {
    queue: data.queue,
    sort: data.sort,
    search,
    tagId: data.tag,
    filter: queueFilterOf(ctx, data),
    withTags: true,
    offset: (data.page - 1) * QUEUE_PAGE_SIZE,
    limit: QUEUE_PAGE_SIZE + (options.lookahead ? 2 : 1),
    ...(after ? { after } : {}),
  };
  const rowsStarted = trace ? performance.now() : 0;
  const { rows, statusCounts } = options.statusCounts ? await queueRowsWithCountsTx(ctx.actor, query) : { rows: await queueRowsTx(ctx.actor, query), statusCounts: null };
  if (trace) queueStages.publish({ stage: options.statusCounts ? 'queueRowsWithCountsTx' : 'queueRowsTx', ms: performance.now() - rowsStarted });
  const pageStarted = trace ? performance.now() : 0;
  const page = rows.slice(0, QUEUE_PAGE_SIZE);
  const last = page.at(-1);
  const [config, orgs, names] = await Promise.all([
    loadSlaConfigForRequest(ctx.actor),
    orgSummaries(ctx, page.map((row) => row.orgId)),
    namesOf(ctx.actor, page.map((row) => row.assigneeId).filter((id): id is string => id !== null)),
  ]);
  const now = new Date();
  const result: QueueList = {
    items: page.map((row) => {
      const cal = calendarFor(config, row.priority);
      return {
        number: row.number,
        title: row.title,
        status: row.status,
        priority: row.priority,
        orgName: orgs.get(row.orgId)?.name ?? '',
        assigneeId: row.assigneeId,
        assigneeName: row.assigneeId ? (names.get(row.assigneeId) ?? null) : null,
        line: row.queue,
        dueOn: row.dueOn,
        slaPhase: CALM_STATUSES.includes(row.status) ? 'calm' : slaPhase(row.dueOn, shownSlaStart(row), now, cal),
        minutesLeft: row.dueOn ? workingMinutesBetween(now, row.dueOn, cal) : null,
        slaClock: config.policies[row.priority].clock,
        overdue: row.dueOn !== null && row.dueOn.getTime() <= now.getTime(),
        snoozedUntil: row.snoozedUntil && row.snoozedUntil.getTime() > now.getTime() ? row.snoozedUntil : null,
        snoozeReturned: row.snoozeReturnedOn !== null && row.status !== 'resolved' && row.status !== 'closed',
        clientWaitingSince: row.clientWaitingSince,
        aiHandoffReason: row.aiHandoffReason,
        closeRequested: row.closeRequestedOn !== null,
        source: row.source,
        wasBreached: wasBreached(row.status, row.breachedBefore, row.dueOn, now),
        tags: row.tags,
      };
    }),
    hasMore: rows.length > QUEUE_PAGE_SIZE,
    nextCursor: rows.length > QUEUE_PAGE_SIZE && last ? cursorOf(last) : null,
    ...(options.lookahead && rows.length === QUEUE_PAGE_SIZE + 1 ? { onlyRemainingNumber: rows[QUEUE_PAGE_SIZE]!.number } : {}),
    searchTooShort: false,
    // При неполной выдаче индекса доступные строки дополняет SQL внутри области очереди.
    searchTruncated: search?.truncated ?? false,
    ...(search?.text && !search.textIds ? { searchBasic: true } : {}),
    statusCounts,
  };
  if (trace) queueStages.publish({ stage: 'queuePage', ms: performance.now() - pageStarted });
  return result;
}

export function queueCounts(ctx: StaffContext): Promise<Record<QueueKey, number | null>> {
  return queueCountsTx(ctx.actor);
}

/** Счётчик одной очереди для разбора обращений (решение 0529). */
export function queueCount(ctx: StaffContext, queue: QueueKey): Promise<number | null> {
  if (ctx.actor.type !== 'staff') throw new HdtError('forbidden');
  return queueCountTx(ctx.actor, parseInput(queueInput.shape.queue, queue));
}

/** Боковая панель страницы очередей одной транзакцией: счётчики, фильтры, число "Неопознанных". */
export function queueSidebar(ctx: StaffContext): Promise<{ counts: Record<QueueKey, number | null>; filters: SavedFilter[]; unidentified: number }> {
  return queueSidebarTx(ctx.actor);
}

export function listFilters(ctx: StaffContext): Promise<SavedFilter[]> {
  return listFiltersTx(ctx.actor);
}

export async function saveFilter(ctx: StaffContext, input: unknown): Promise<string> {
  const data = parseInput(savedFilterInput, input);
  return saveFilterTx(ctx.actor, data);
}

/** Переименовать свой список (план UX8, решение 4): { filterId, name }. Чужой и несуществующий: not_found. */
export async function renameFilter(ctx: StaffContext, input: unknown): Promise<void> {
  await renameFilterTx(ctx.actor, parseInput(renameFilterInput, input));
}

export async function deleteFilter(ctx: StaffContext, filterId: unknown): Promise<void> {
  await deleteFilterTx(ctx.actor, parseInput(z.uuid(), filterId));
}

// --- Действия сотрудника (план M3, задача 7) ---

/** "Взять себе" (FR-AG-02). Уже взял другой: already_taken с его именем. */
export async function takeTicket(ctx: StaffContext, number: unknown): Promise<void> {
  const parsed = parseInput(numberInput, number);
  try {
    await takeTx(ctx.actor, parsed, ctx.user.name);
    await wakeAutomation();
  } catch (error) {
    if (isHdtError(error) && error.code === 'already_taken' && error.holderId) {
      const name = (await namesOf(ctx.actor, [error.holderId])).get(error.holderId);
      throw new HdtError('already_taken', { holderId: error.holderId, holderName: name });
    }
    throw error;
  }
}

/** Назначить коллегу или снять исполнителя (FR-AG-02). Исполнитель только из сотрудников, которые ведут обращения. */
/** opts.roster: справочник назначаемых, прочитанный один раз на пачку массового действия (HDT2, К22). */
export async function assignTicket(ctx: StaffContext, input: unknown, opts: { roster?: Awaited<ReturnType<typeof listAssignableStaff>> } = {}): Promise<void> {
  assertCanWrite(ctx.actor);
  const data = parseInput(assignInput, input);
  const seen = data.seenVersion ? new Date(data.seenVersion) : undefined;
  if (data.assigneeId === null) return assignTx(ctx.actor, data.number, null, seen);
  const assignee = (opts.roster ?? (await listAssignableStaff(ctx))).find((s) => s.userId === data.assigneeId);
  if (!assignee) throw new HdtError('invalid_input');
  await assignTx(ctx.actor, data.number, { id: assignee.userId, name: assignee.name, role: assignee.role }, seen);
}

/**
 * Действие выполняет макрос (план M8, задача 6): проверки, история и журнал те же, что у ручного действия, но событие
 * предметной области помечается как порождённое правилом, и правила на него не срабатывают (FR-AUTO-07). Признак
 * задаёт только серверный код макроса: из ввода страницы он не читается.
 */
export type StaffActionOptions = { byMacro?: boolean };

/** Статус по таблице 7.2; "Решено" с итогом (FR-AG-09). */
export async function setStatus(ctx: StaffContext, input: unknown, opts: StaffActionOptions = {}): Promise<void> {
  assertCanWrite(ctx.actor);
  const data = parseInput(statusInput, input);
  await setStatusTx(ctx.actor, data.number, data.to, {
    resolution: data.resolution,
    version: data.version,
    seen: data.seenVersion ? new Date(data.seenVersion) : undefined,
    byRule: opts.byMacro === true,
  });
  await wakeOutbox();
  await wakeAutomation();
}

/** Закрыть по просьбе клиента (решение 0317): разрешённые переходы до "Закрыто" с итогом "Вопрос снят клиентом". */
export async function closeOnRequest(ctx: StaffContext, input: unknown): Promise<void> {
  assertCanWrite(ctx.actor);
  const data = parseInput(closeOnRequestInput, input);
  await closeOnRequestTx(ctx.actor, data.number, data.seenVersion ? new Date(data.seenVersion) : undefined);
  await wakeOutbox();
  await wakeAutomation();
}

/** Приоритет с причиной (FR-SLA-03). Пустая причина: reason_required. */
export async function setPriority(ctx: StaffContext, input: unknown, opts: StaffActionOptions = {}): Promise<void> {
  assertCanWrite(ctx.actor);
  const data = parseInput(priorityInput, input);
  // Причина обязательна при смене приоритета; подтверждение того же приоритета идёт без неё (аудит 06.12.2026, Р-4).
  // Текущий приоритет знает только транзакция: проверка в setPriorityTx.
  await setPriorityTx(ctx.actor, data.number, data.priority, data.reason, data.seenVersion ? new Date(data.seenVersion) : undefined, { byRule: opts.byMacro === true });
  await wakeAutomation();
}

export async function setTicketType(ctx: StaffContext, input: unknown): Promise<void> {
  assertCanWrite(ctx.actor);
  const data = parseInput(typeInput, input);
  await setTypeTx(ctx.actor, data.number, data.type, data.seenVersion ? new Date(data.seenVersion) : undefined);
}

/** Модуль из справочника; отключённый и неизвестный отклоняются. */
export async function setTicketModule(ctx: StaffContext, input: unknown): Promise<void> {
  assertCanWrite(ctx.actor);
  const data = parseInput(moduleInput, input);
  if (data.moduleId && !(await isActiveModule(ctx.actor, data.moduleId))) throw new HdtError('invalid_input');
  await setModuleTx(ctx.actor, data.number, data.moduleId, data.seenVersion ? new Date(data.seenVersion) : undefined);
}

/** Отложить до момента в будущем, не дальше года (FR-AG-13, UX-A-11); null снимает. */
export async function snoozeTicket(ctx: StaffContext, input: unknown): Promise<void> {
  assertCanWrite(ctx.actor);
  const data = parseInput(snoozeInput, input);
  await snoozeTx(ctx.actor, data.number, data.until, data.seenVersion ? new Date(data.seenVersion) : undefined);
}

export type { SavedFilter } from '../core/agent-queues';
export { QUEUE_KEYS, QUEUE_SORTS, queueKeysFor, type QueueKey, type QueueSort } from '../core/agent-queue-keys';
export { defaultQueueSort, hasQueueFilters, QUEUE_FILTERS, SAVED_QUERY_KEYS, savedQueueHref, queueActionHref, queueHref, queueReturnHref, queueTicketHref, readQueueLocation, triageTicketHref, searchAllHref, ticketQueueLocation, type QueueFilters, type QueueLocation, type QueueTarget } from '../queue-href';

// --- Благодарности, не открывшие обращение (FR-TK-14; план M3, задача 13) ---

export type ThanksRow = { number: number; orgName: string; body: string; createdOn: Date };

/**
 * Список "Не открыли обращение": благодарности на решённые обращения, новые первыми. next: ключ следующей страницы
 * (HDT2, М24), его нет на последней.
 */
export async function listThanks(ctx: StaffContext, input: unknown): Promise<{ items: ThanksRow[]; next: string | null }> {
  const { after, q } = parseInput(thanksInput, input ?? {});
  const [micros, messageId] = after ? after.split('.') : [];
  const rows = await thanksRowsTx(ctx.actor, micros && messageId ? { micros, messageId } : undefined, q, q ? await findOrgIds(ctx,q) : []);
  const shown = rows.slice(0, THANKS_PAGE_SIZE);
  const orgs = await orgSummaries(ctx, [...new Set(shown.map((row) => row.orgId))]);
  return {
    items: shown.map((row) => ({ number: row.number, orgName: orgs.get(row.orgId)?.name ?? '', body: row.body, createdOn: row.createdOn })),
    next: rows.length > THANKS_PAGE_SIZE ? (shown.at(-1)?.key ?? null) : null,
  };
}

// --- Следующее обращение очереди (FR-AG-17, UX-A-04; план M3, задача 14) ---

/**
 * Следующее обращение той же очереди и сортировки после afterNumber, по ключу текущего, без смещения и без 200 строк
 * (план HDT1, М4). Если текущего в очереди уже нет (ответ увёл его из "Новых"), берётся первое другое. Нет: null.
 */
export async function nextInQueue(ctx: StaffContext, input: unknown): Promise<number | null> {
  const data = parseInput(nextInput, input);
  // Строка короче предела поиска не фильтрует: переход идёт по очереди без поиска, а не останавливается молча
  // на текущем обращении после "Отправить и к следующему" (решение 0255).
  const found = await searchOf(ctx, data.q);
  const search = found === 'too_short' ? undefined : found;
  const after = afterOf(data.after);
  return nextInQueueTx(ctx.actor, {
    queue: data.queue,
    sort: data.sort,
    search,
    tagId: data.tag,
    filter: queueFilterOf(ctx, data),
    afterNumber: data.afterNumber,
    ...(after ? { after } : {}),
  });
}
