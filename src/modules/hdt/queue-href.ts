import { QUEUE_KEYS, QUEUE_SORTS, type QueueKey, type QueueSort } from './core/agent-queue-keys';
import { PRIORITIES, type Priority, TICKET_SOURCES, TICKET_STATUSES, type TicketSource, type TicketStatus } from './pref';

// Модуль hdt: адреса страницы очередей сотрудника. У очереди "Все" сортировка по умолчанию своя (по последнему
// изменению: по сроку вперёд вышли бы давно закрытые обращения), у остальных по сроку. Поэтому "сортировки нет
// в адресе" значит разное для разных очередей, и ссылка считает умолчание для той очереди, куда ведёт
// (итоговая проверка волны 1, замечание F2).

/**
 * Отбор очереди (UX-A-09; решение 0296, п. 11; решение 0303): приоритет, статус, исполнитель, канал и организация (план
 * UX8, решение 4). Исполнитель: "me" (сам сотрудник, берётся из актора), "none" (без исполнителя) или идентификатор
 * сотрудника. Организация только сужает то, что сотрудник и так видит под RLS: это отбор, а не чья-то идентичность.
 */
export type QueueFilters = { priority?: Priority; status?: TicketStatus; assignee?: string; channel?: TicketSource; org?: string };
export const QUEUE_FILTERS = ['priority', 'status', 'assignee', 'channel', 'org'] as const satisfies readonly (keyof QueueFilters)[];

/** Поля сохранённого списка (FR-AG-14; план UX8, решение 4): очередь, сортировка, поиск, тег и весь отбор. */
export const SAVED_QUERY_KEYS = ['queue', 'sort', 'q', 'tag', ...QUEUE_FILTERS] as const;
export type SavedQueryLike = Partial<Record<(typeof SAVED_QUERY_KEYS)[number], string>>;

/** Где сотрудник сейчас. sortChosen: сортировка задана в адресе им самим, а не взята по умолчанию. */
export type QueueLocation = { queue: QueueKey; sort: QueueSort; sortChosen: boolean; q?: string; tag?: string; dialogs?: boolean } & QueueFilters;
/** after: ключ листания (значение сортировки и ticket_id, план HDT1, М4); с ним номер страницы в адрес не пишется. */
export type QueueTarget = { queue?: QueueKey; sort?: QueueSort; q?: string; tag?: string; page?: number; after?: string } & QueueFilters;

export const defaultQueueSort = (queue: QueueKey): QueueSort => (queue === 'all' ? 'updated' : 'sla');

const AFTER = /^(?:\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z|-)_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TAG = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ORG = TAG;
const ASSIGNEE = /^(?:me|none|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

type QueueSearch = Partial<Record<'queue' | 'sort' | 'q' | 'tag' | 'page' | 'after' | 'view' | (typeof QUEUE_FILTERS)[number], unknown>>;
type QueuePagination = Pick<QueueTarget, 'after' | 'page'>;
type QueueView = QueueLocation & QueuePagination & { page: number };

export function readQueueLocation(params: QueueSearch, fallback: QueueKey = 'new'): QueueView {
  const queue = QUEUE_KEYS.find((key) => key === params.queue) ?? fallback;
  const chosen = QUEUE_SORTS.find((key) => key === params.sort);
  const sort = chosen ?? defaultQueueSort(queue);
  const q = typeof params.q === 'string' ? params.q.trim().slice(0, 200) || undefined : undefined;
  const tag = typeof params.tag === 'string' && TAG.test(params.tag) ? params.tag : undefined;
  const priority = PRIORITIES.find((value) => value === params.priority);
  const status = TICKET_STATUSES.find((value) => value === params.status);
  const assignee = typeof params.assignee === 'string' && ASSIGNEE.test(params.assignee) ? params.assignee : undefined;
  const channel = TICKET_SOURCES.find((value) => value === params.channel);
  const org = typeof params.org === 'string' && ORG.test(params.org) ? params.org : undefined;
  const requestedPage = typeof params.page === 'string' ? Number(params.page) : 1;
  const page = Number.isInteger(requestedPage) ? Math.max(1, Math.min(1000, requestedPage)) : 1;
  const cursor = typeof params.after === 'string' ? params.after : '';
  // Ключ листания у всех сортировок (план HDT1, М4); "-" вместо значения: срока или ожидания клиента нет.
  const after = AFTER.test(cursor) && (cursor.startsWith('-_') || !Number.isNaN(Date.parse(`${cursor.slice(0, 23)}Z`))) ? cursor : undefined;
  return { queue, sort, sortChosen: Boolean(chosen), q, tag, priority, status, assignee, channel, org, page, after, ...(params.view === 'dialogs' && { dialogs: true }) };
}

/** Задан ли отбор: тег или любой из отборов очереди. По нему страница предлагает "Сбросить фильтры". */
export function hasQueueFilters(location: Pick<QueueLocation, 'tag' | (typeof QUEUE_FILTERS)[number]>): boolean {
  return Boolean(location.tag) || QUEUE_FILTERS.some((key) => location[key] !== undefined);
}

/**
 * Поиск в рабочей очереди ничего не нашёл: тот же запрос во всех обращениях (FR-AG-10 "Поиск по всем обращениям";
 * аудит 06.12.2026, Р-1; решение 0283). from называет очередь, где искали сначала: страница говорит об этом. Фильтр по
 * тегу живёт в рабочей очереди и снимается. В очереди "Все" и без запроса продолжать некуда: null.
 */
export function searchAllHref(current: QueueLocation): string | null {
  // С отбором по приоритету, статусу, исполнителю или каналу пусто значит "по отбору ничего нет": страница предлагает
  // сбросить отбор, а не уводит в "Все", где отбор пропал бы (решение 0303).
  if (current.queue === 'all' || !current.q || QUEUE_FILTERS.some((key) => current[key] !== undefined)) return null;
  // Сортировка по умолчанию рабочей очереди (по сроку) в "Все" не переносится: форма поиска отправляет её всегда, а в
  // "Все" она идёт без индекса (аудит 06.12.2026, П8). Выбранная другая сортировка сохраняется.
  const sort = current.sort === defaultQueueSort(current.queue) ? defaultQueueSort('all') : current.sort;
  return `${queueHref({ ...current, sortChosen: false }, { queue: 'all', sort, tag: undefined })}&from=${current.queue}`;
}

/**
 * Адрес сохранённого списка: своя очередь, сортировка, поиск, тег и отбор (решение 0303; план UX8, решение 4). Значения
 * читаются той же проверкой, что и адрес страницы: неверное значение в старой записи просто не применяется,
 * неизвестная очередь открывается как "Все". Отбор текущего адреса в список не переносится.
 */
export function savedQueueHref(current: QueueLocation, query: SavedQueryLike): string {
  const saved = readQueueLocation(query, 'all');
  return queueHref(current, {
    queue: saved.queue,
    sort: saved.sort,
    q: saved.q,
    tag: saved.tag,
    ...(Object.fromEntries(QUEUE_FILTERS.map((key) => [key, saved[key]])) as QueueFilters),
    page: 1,
  });
}

export function queueReturnHref(search: QueueSearch): string {
  if (!QUEUE_KEYS.some((key) => key === search.queue)) return '/agent/queues';
  const location = readQueueLocation(search);
  return queueHref(location, location);
}

export function queueTicketHref(number: number, current: QueueLocation, pagination: QueuePagination, shown?: number): string {
  const query = new URLSearchParams(queueHref(current, pagination).split('?')[1]);
  query.set('sort', current.sort);
  if (shown !== undefined) query.set('shown', String(shown));
  return `/agent/tickets/SUP-${number}?${query}`;
}

/**
 * Обращение в режиме разбора очереди (CR-9, решение 0529): адрес обращения из очереди с отметкой triage=1. По ней
 * страница обращения показывает полосу разбора, а "Отправить и к следующему" оставляет режим включённым.
 */
export function triageTicketHref(number: number, current: QueueView): string {
  return `${queueTicketHref(number, current, current)}&triage=1`;
}

const TICKET_PATH = /^\/[a-z]{2}\/agent\/tickets\/(?:SUP-)?\d{1,12}$/i;
const QUEUE_PATH = /^\/[a-z]{2}\/agent\/queues$/;
const QUEUE_PARAMS = ['queue', 'sort', 'q', 'tag', ...QUEUE_FILTERS, 'page', 'after', 'view'] as const;

export function ticketQueueLocation(path: string): QueueView | null {
  const queryStart = path.indexOf('?');
  if (queryStart === -1 || !TICKET_PATH.test(path.slice(0, queryStart))) return null;
  const params = new URLSearchParams(path.slice(queryStart + 1));
  const search = Object.fromEntries(QUEUE_PARAMS.map((key) => [key, params.getAll(key).length === 1 ? params.get(key) : undefined]));
  return QUEUE_KEYS.some((key) => key === search.queue) ? readQueueLocation(search) : null;
}

/** Адрес результата действия берёт контекст только из текущего адреса обращения. */
export function queueActionHref(target: string, source: string): string {
  const [path, search] = target.split('?', 2) as [string, string?];
  if (!TICKET_PATH.test(path) && !QUEUE_PATH.test(path)) return target;
  const location = ticketQueueLocation(source);
  if (!location) return target;
  const query = new URLSearchParams(queueHref(location, location).split('?')[1]);
  query.set('sort', location.sort);
  for (const [key, value] of new URLSearchParams(search)) {
    if (!QUEUE_PARAMS.some((name) => name === key)) query.set(key, value);
  }
  return `${path}?${query}`;
}

/**
 * Адрес страницы очередей. Сортировка: заданная ссылкой; иначе в той же очереди текущая, а при переходе в другую
 * очередь текущая только если сотрудник выбрал её сам. Сортировка по умолчанию целевой очереди в адрес не пишется.
 */
export function queueHref(current: QueueLocation, next: QueueTarget): string {
  const queue = next.queue ?? current.queue;
  const keepsSort = queue === current.queue || current.sortChosen;
  const sort = next.sort ?? (keepsSort ? current.sort : defaultQueueSort(queue));
  const search = new URLSearchParams();
  search.set('queue', queue);
  // Вид рабочего места живёт в адресе и не изменяет сохранённые отборы.
  if (current.dialogs) search.set('view', 'dialogs');
  if (sort !== defaultQueueSort(queue)) search.set('sort', sort);
  const query = 'q' in next ? next.q : current.q;
  if (query) search.set('q', query);
  // Фильтр по тегу живёт в той же очереди: переход в другую очередь его снимает, если ссылка не задала свой.
  const tag = 'tag' in next ? next.tag : queue === current.queue ? current.tag : undefined;
  if (tag) search.set('tag', tag);
  // Отбор живёт в той же очереди, как тег: ссылка может задать свой или снять его (значение undefined).
  for (const key of QUEUE_FILTERS) {
    const value = key in next ? next[key] : queue === current.queue ? current[key] : undefined;
    if (value) search.set(key, value);
  }
  if (next.after) search.set('after', next.after);
  else if (next.page && next.page > 1) search.set('page', String(next.page));
  return `/agent/queues?${search.toString()}`;
}
