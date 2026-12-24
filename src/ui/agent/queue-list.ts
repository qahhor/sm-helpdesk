import type { QueueRow, QueueSort } from '@/modules/hdt/api';
import type { ThSort } from '@/ui/components/DataTable';

// Таблица очереди по образцу "Список" Smartup Web 3.15 (план U1, решение 6; решение 0303): состав колонок, строка
// итогов и сортировка в заголовке. Без разметки: страница очередей собирает таблицу из DataTable.

export type QueueColumn = 'select' | 'priority' | 'number' | 'title' | 'status' | 'sla' | 'assignee';

/**
 * Состав колонок. Пустой колонки предпросмотра больше нет: предпросмотр стоит рядом только когда строка выбрана, и
 * тогда таблица компактная (номер, тема, приоритет, статус, срок). Флажок выбора только у тех, кто пишет (не product).
 * hidden: столбцы, которые сотрудник скрыл в меню "Столбцы".
 */
export function queueColumns({ canWrite, compact, hidden = [] }: { canWrite: boolean; compact: boolean; hidden?: readonly string[] }): QueueColumn[] {
  const all: QueueColumn[] = compact
    ? ['priority', 'number', 'title', 'status', 'sla']
    : ['priority', 'number', 'title', 'status', 'sla', 'assignee'];
  // Скрытые сотрудником столбцы (MR12, решение 0509): номер и тема в перечне скрываемых не бывают.
  const columns = all.filter((column) => !hidden.includes(column));
  return canWrite ? ['select', ...columns] : columns;
}

export type QueueSummary = { shown: number; urgent: number; breached: number; unassigned: number };

/** Строка итогов под таблицей: сколько строк на странице, сколько из них P1, с нарушенным сроком и без исполнителя. */
export function queueSummary(rows: Pick<QueueRow, 'priority' | 'slaPhase' | 'assigneeId'>[]): QueueSummary {
  return {
    shown: rows.length,
    urgent: rows.filter((row) => row.priority === 'p1').length,
    breached: rows.filter((row) => row.slaPhase === 'breached').length,
    unassigned: rows.filter((row) => row.assigneeId === null).length,
  };
}

/**
 * Колонки с сортировкой в заголовке: сортировка очереди и её направление. "Срок" сортирует по ближайшему сроку;
 * "По последнему изменению" и "Клиент ждёт дольше всего" своих колонок не имеют и выбираются списком "Сортировка".
 */
const SORT_COLUMNS: Partial<Record<QueueColumn, { sort: QueueSort; direction: 'asc' | 'desc' }>> = {
  sla: { sort: 'sla', direction: 'asc' },
};

/** Сортировка заголовка колонки для Th: адрес очереди с этой сортировкой и направление, если таблица сортирована по ней. */
export function queueSortHeader(column: QueueColumn | string, current: QueueSort, hrefFor: (sort: QueueSort) => string): ThSort | undefined {
  const sort = SORT_COLUMNS[column as QueueColumn];
  if (!sort) return undefined;
  return { href: hrefFor(sort.sort), direction: current === sort.sort ? sort.direction : null };
}

/**
 * Подсказка "Начните с очередей" на главной (аудит удобства 06.12.2026, Р-10; план UX8, решение 6): только когда в
 * "Моих" и "Новых" нет обращений. Счётчики те же, что главная уже получает; не посчитанный считается пустым.
 */
export function queuesHintVisible(counts: { mine: number | null; new: number | null }): boolean {
  return (counts.mine ?? 0) === 0 && (counts.new ?? 0) === 0;
}

/**
 * Подсказка Теза над очередью (сверка с холстом 14.12, решение 0389 п. 27): строки страницы с меткой "скоро"
 * (FR-SLA-06; план HDR2, 1.3), ближайшие первыми. Нарушенные уже видны в "Срок нарушен" и в итогах, ожидание клиента
 * и решённые спокойны. Считается по строкам страницы, без нового запроса.
 */
export function slaSoon(rows: Pick<QueueRow, 'number' | 'slaPhase' | 'minutesLeft'>[]): { count: number; first: number[] } {
  const soon = rows
    .filter((row) => row.slaPhase === 'soon')
    .sort((a, b) => (a.minutesLeft ?? 0) - (b.minutesLeft ?? 0));
  return { count: soon.length, first: soon.slice(0, 2).map((row) => row.number) };
}
