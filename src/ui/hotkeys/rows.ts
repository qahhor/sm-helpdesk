// Строки списка для клавиш J, K и X (план U2, шаг U2-12б; решение 0389, пункт 21). Здесь только расчёт и поиск в
// разметке: обработчики подключает RowKeys (списки разделов) и QueueKeys (очередь).

/** Номер строки после шага. Ни одна не выбрана (-1): J берёт первую, K последнюю. За края не выходит. */
export function stepRow(count: number, current: number, step: 1 | -1): number {
  if (count === 0) return -1;
  if (current < 0) return step === 1 ? 0 : count - 1;
  return Math.min(count - 1, Math.max(0, current + step));
}

/** Строки "Показано from-to" для страницы page по size строк, на которой rows строк. */
export function listRange(page: number, size: number, rows: number): { from: number; to: number } {
  if (rows === 0) return { from: 0, to: 0 };
  const from = (Math.max(1, page) - 1) * size + 1;
  return { from, to: from + rows - 1 };
}

/** Ссылка строки: отмеченная data-row-link или первая ссылка строки. Строки без ссылки клавиши пропускают. */
export function rowLink(row: Element): HTMLAnchorElement | null {
  return row.querySelector<HTMLAnchorElement>('a[data-row-link]') ?? row.querySelector<HTMLAnchorElement>('a[href]');
}

/** Строки таблицы, у которых есть ссылка. */
export function linkedRows(table: Element): HTMLTableRowElement[] {
  return [...table.querySelectorAll<HTMLTableRowElement>('tbody tr')].filter((row) => rowLink(row) !== null);
}

/** X: переключить флажок строки, в которой стоит фокус. false: фокуса в строке нет или у строки нет флажка. */
export function toggleRowCheckbox(doc: Document): boolean {
  const row = doc.activeElement?.closest('tr');
  const box = row?.querySelector<HTMLInputElement>('input[type="checkbox"]:not(:disabled)');
  if (!box) return false;
  box.click();
  return true;
}
