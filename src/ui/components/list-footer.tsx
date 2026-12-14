import { getTranslations } from 'next-intl/server';
import { TableFooter } from './TableFooter';

// Подвал таблицы списка готовыми строками common.list (план U2, шаг U2-12а; решение 0389, пункты 20-21). total не
// задан: список идёт по курсору и числа всего страница не знает, строка "Показано 51-100". keys: false у таблиц без
// ссылок в строках; select: у строк есть флажки. Пустой список подвала не получает: его объясняет пустое состояние.
export async function listFooter({ from, to, total, keys = true, select = false, ownKeys = false }: { from: number; to: number; total?: number; keys?: boolean; select?: boolean; ownKeys?: boolean }) {
  if (to === 0) return null;
  const c = await getTranslations('common.list');
  const shown = total === undefined ? c('shownRange', { from, to }) : c('shown', { from, to, total });
  return <TableFooter shown={shown} keys={keys ? { rows: c('keys.rows'), open: c('keys.open'), ...(select ? { select: c('keys.select') } : {}) } : undefined} ownKeys={ownKeys} />;
}

/** Подвал списка, который показан целиком: "Показано 1-N из N". */
export function wholeListFooter(rows: number, options: { keys?: boolean; select?: boolean } = {}) {
  return listFooter({ from: rows === 0 ? 0 : 1, to: rows, total: rows, ...options });
}
