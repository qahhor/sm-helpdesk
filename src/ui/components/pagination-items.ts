// Номера страниц для Pagination (решение 0298): первая, последняя, текущая с соседями, пропуски между ними.
// Пропуск в одну страницу заменяется самой страницей: "1 2 3", а не "1 … 3".

export type PageItem = number | 'gap';

export function paginationItems(page: number, pageCount: number, siblings = 1): PageItem[] {
  if (pageCount < 1) return [];
  const current = Math.min(Math.max(1, page), pageCount);
  const shown = new Set<number>([1, pageCount]);
  for (let p = current - siblings; p <= current + siblings; p++) if (p >= 1 && p <= pageCount) shown.add(p);
  // Начало и конец списка показываются шире, чтобы не было пропуска рядом с краем: 1 2 3 … 10, а не 1 2 … 10.
  if (current <= siblings + 2) for (let p = 1; p <= Math.min(pageCount, siblings * 2 + 3); p++) shown.add(p);
  if (current >= pageCount - siblings - 1) for (let p = Math.max(1, pageCount - siblings * 2 - 2); p <= pageCount; p++) shown.add(p);
  const sorted = [...shown].sort((a, b) => a - b);
  const items: PageItem[] = [];
  let previous = 0;
  for (const p of sorted) {
    if (p - previous === 2) items.push(p - 1);
    else if (p - previous > 2) items.push('gap');
    items.push(p);
    previous = p;
  }
  return items;
}
