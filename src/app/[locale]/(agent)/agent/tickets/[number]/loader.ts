import { cache } from 'react';
import { messageTranslations } from '@/modules/hda/api/message-ai';
import { replyChannelChoice } from '@/modules/hdh/api/replies';
import { regulationForTicket } from '@/modules/hdk/api/regulations';
import { replyOptions } from '@/modules/hdr/api';
import { canHandleLine, canWriteTickets, isDevelopmentRole, getAgentTicket, HDT_ERROR_CODES, loadDraft, messageOriginals, nextInQueue, queueCount, readQueueLocation, TRANSFERABLE_STATUSES } from '@/modules/hdt/api';
import { listStaffDirectory, type StaffContext } from '@/modules/hdu/api';
import { DEV_TASK_ERROR_CODES, devTaskFor, devTrackerMode, listRunnableMacros } from '@/modules/hdw/api';
import { HDP_ERROR_CODES } from '@/modules/hdp/api';
import { isLocale } from '@/i18n/locales';

// Данные страницы обращения у сотрудника: обращение с историей, справочники для действий, права на передачу
// между линиями, итог прошлого действия из адреса. Вынесено из страницы (аудит 23.11.2026, находка A8): загрузка
// данных и права отдельно от разметки.

/** Коды "сделано" в адресе страницы после действия. */
export const DONE = ['taken', 'assigned', 'status', 'priority', 'type', 'module', 'snoozed', 'sent', 'sent_resolved', 'noted', 'transferred', 'returned', 'toSales', 'fromSales', 'merged', 'created', 'invited', 'tagged', 'untagged', 'dev_sent', 'dev_unlinked', 'dev_status', 'triaged', 'flagged', 'translating', 'summarizing', 'freeMarked', 'problem_linked', 'problem_unlinked', 'code_requested', 'closed_on_request'] as const;
/** Отказы действий знаний из кода (веха M8c): код ошибки модуля hda с приставкой code_. */
const CODE_ERROR_CODES = ['code_not_found', 'code_forbidden', 'code_ai_disabled', 'code_invalid_input'] as const;

/** Отказы создания решения из обращения (план M5, задача 7): код модуля решений с приставкой solution_. */
const SOLUTION_ERROR_CODES = ['solution_not_resolved', 'solution_forbidden', 'solution_not_found', 'solution_invalid_input'] as const;
/** Отказы действий с известной проблемой (план M5c): код модуля проблем с приставкой problem_. */
const PROBLEM_ERROR_CODES = HDP_ERROR_CODES.map((code) => `problem_${code}` as const);

export type TicketPageSearch = { done?: string; error?: string; call?: string; ch?: string; queue?: string; sort?: string; q?: string; tag?: string; page?: string; after?: string; shown?: string; triage?: string; view?: string; inbox?: string; order?: string };

/**
 * Режим разбора очереди (CR-9 разбора Crisp, решение 0529): обращения очереди одно за другим. Следующее по той же
 * очереди, сортировке и отбору, что "Отправить и к следующему"; сколько осталось в очереди (без отбора, как в списке
 * очередей слева). Нет очереди в адресе: режима нет.
 */
async function triageOf(staff: StaffContext, search: TicketPageSearch, number: number) {
  if (search.triage !== '1' || !search.queue) return null;
  const location = readQueueLocation(search, 'mine');
  const [next, remaining] = await Promise.all([
    nextInQueue(staff, { ...location, afterNumber: number }).catch(() => null),
    queueCount(staff, location.queue),
  ]);
  return { queue: location.queue, next, remaining };
}

// Метаданные и экран делят запрос только в пределах текущего рендера и актора.
export const readAgentTicket = cache((staff: StaffContext, raw: string | null, shown: string | undefined) =>
  raw ? getAgentTicket(staff, raw, { shown }) : null,
);

/** Всё, что нужно странице. Нет обращения с таким номером: null (страница отвечает "не найдено"). */
export async function loadTicketPage(staff: StaffContext, raw: string | null, search: TicketPageSearch, locale: string) {
  const ticket = await readAgentTicket(staff, raw, search.shown);
  if (!ticket) return null;
  // Ведёт обращение роль, которая ведёт его линию (EXT1-5, решение 0348): продажи только линию продаж, первая и вторая
  // линия не её; product только читает. Остальным страница только для чтения.
  const canWrite = canHandleLine(staff.actor.staffRole, ticket.line);
  const [directory, options, draft, macros] = canWrite
    ? await Promise.all([
        listStaffDirectory(staff),
        replyOptions(staff, { moduleId: ticket.moduleId }, locale),
        loadDraft(staff, ticket.number),
        // Включённые макросы для меню "Макросы" (FR-AG-15).
        listRunnableMacros(staff),
      ])
    : [[], null, null, []];
  // Линии (FR-LINE-03, 04): передать может тот, кто ведёт обращения, с первой линии; вернуть вторая линия, care, admin.
  const canTransfer = canWrite && ticket.line === 'l1' && TRANSFERABLE_STATUSES.includes(ticket.status);
  const canReturn =
    isDevelopmentRole(staff.actor.staffRole) &&
    ticket.line !== 'l1' &&
    ticket.line !== 'sales' &&
    ticket.status !== 'resolved' &&
    ticket.status !== 'closed';
  // Передать в продажи и вернуть поддержке (EXT1-5): тот, кто ведёт линию, из открытого статуса.
  const salesMove: 'sales' | 'l1' | null = canWrite && TRANSFERABLE_STATUSES.includes(ticket.status) && ticket.mergedInto === null ? (ticket.line === 'sales' ? 'l1' : 'sales') : null;
  // Два этапа ограничивают одновременное занятие соединений пула одной страницей (решение 0291).
  const [playbook, devTask, channels, translations, originals] = await Promise.all([
    // Регламент или памятка первой линии для модуля и типа (KB-54, веха K4): опубликованный регламент модуля, памятка
    // модуля, общий регламент типа, общая памятка. Пока регламент не опубликован, видна прежняя памятка.
    canTransfer ? regulationForTicket(staff, { moduleId: ticket.moduleId, type: ticket.type, locale: isLocale(locale) ? locale : 'ru' }) : null,
    // Задача разработки (FR-DEV): блок читают все сотрудники; передать, отвязать и сменить статус задачи могут вторая
    // линия, care и admin.
    devTaskFor(staff, ticket.facts),
    // Каналы для ответа (веха C0, 19.14): диалоги обращения и личные диалоги автора. В объединённое не отвечают.
    canWrite && ticket.mergedInto === null
      ? replyChannelChoice(staff.actor, { ticketId: ticket.ticketId, authorId: ticket.author.id, lastClientFromChannel: ticket.lastClientFromChannel, visibility: ticket.visibility, ...(ticket.org ? { orgId: ticket.org.orgId } : {}) })
      : { options: [], defaultThreadId: null },
    // Машинные переводы сообщений клиента (FR-AG-11): только сотруднику, только при включённой AI-обработке организации.
    ticket.org ? messageTranslations(staff, { ticketId: ticket.ticketId }) : { aiAllowed: false, items: [] },
    // Тексты сотрудников до машинного перевода на язык клиента (CMP1-1, часть В; решение 0350): только сотрудникам.
    messageOriginals(staff, { ticketId: ticket.ticketId }),
  ]);
  // Кнопка "Передать в разработку" есть, когда переход разрешён (из "В работе") или обращение уже "В разработке", но
  // ещё без задачи.
  const canDevelop = isDevelopmentRole(staff.actor.staffRole);
  const canHandOver = canDevelop && !devTask && ticket.mergedInto === null && (ticket.status === 'in_progress' || ticket.status === 'in_development');
  const { queue: fromQueue, sort: fromSort } = readQueueLocation(search, 'mine');
  const triage = await triageOf(staff, search, ticket.number);
  return {
    triage,
    ticket,
    canWrite,
    // Один справочник для двух полей. Роль продукта можно упомянуть, назначить исполнителем нельзя.
    assignable: directory.filter((person) => canWriteTickets(person.role)),
    directory,
    modules: options?.modules ?? [],
    draft,
    templates: options?.templates ?? [],
    knownTags: options?.tags ?? [],
    macros,
    canTransfer,
    canReturn,
    salesMove,
    playbook,
    devTask,
    canDevelop,
    canHandOver,
    channels,
    translations,
    originals,
    devMode: devTrackerMode(),
    // Очередь и сортировка, из которых открыто обращение (FR-AG-17): по ним "Отправить и к следующему".
    fromQueue,
    fromSort,
    done: DONE.find((code) => code === search.done),
    error: [...HDT_ERROR_CODES, ...DEV_TASK_ERROR_CODES, ...SOLUTION_ERROR_CODES, ...PROBLEM_ERROR_CODES, ...CODE_ERROR_CODES].find((code) => code === search.error),
    // Сводка "что изменилось" для ошибки changed: три числа из адреса, ничего кроме чисел не принимается.
    changed: changedOf(search.ch),
  };
}

/** Сводка изменений из адреса страницы: "сообщений.статус.исполнитель", например "2.1.0". */
function changedOf(raw: string | undefined): { newMessages: number; statusChanged: boolean; assigneeChanged: boolean } | null {
  const match = /^(\d{1,4})\.([01])\.([01])$/.exec(raw ?? '');
  return match ? { newMessages: Number(match[1]), statusChanged: match[2] === '1', assigneeChanged: match[3] === '1' } : null;
}
