// Сортировка таблицы ссылкой в заголовке (образец "Список" Smartup Web, ТЗ 8.11; решение 0298). Значение параметра
// адреса: "колонка" по возрастанию, "-колонка" по убыванию. Списки со своими именами сортировок (очереди) передают
// в Th готовые адрес и направление, помощник им не нужен.

export type SortDirection = 'asc' | 'desc';

export function parseSort(value: string | null | undefined): { column: string; direction: SortDirection } | null {
  if (!value) return null;
  const desc = value.startsWith('-');
  const column = desc ? value.slice(1) : value;
  return column ? { column, direction: desc ? 'desc' : 'asc' } : null;
}

/**
 * Значение параметра после нажатия на заголовок колонки: та же колонка меняет направление, другая начинается
 * с направления по умолчанию (даты обычно сначала новые: "desc").
 */
export function sortParamFor(current: string | null | undefined, column: string, first: SortDirection = 'asc'): string {
  const sort = parseSort(current);
  const direction = sort?.column === column ? (sort.direction === 'asc' ? 'desc' : 'asc') : first;
  return direction === 'desc' ? `-${column}` : column;
}

/** Значение aria-sort для заголовка колонки. */
export function ariaSort(current: string | null | undefined, column: string): 'ascending' | 'descending' | 'none' {
  const sort = parseSort(current);
  if (sort?.column !== column) return 'none';
  return sort.direction === 'asc' ? 'ascending' : 'descending';
}
