// Номер обращения для людей (FR-TK-05): SUP-1042. Одно место для префикса на весь интерфейс (план U1, решение 7;
// решение 0298). Модуль обращений берёт тот же помощник (src/modules/hdt/util.ts, formatNumber). Тексты писем и бота
// со своим форматом ([SUP-1042] в теме письма) собирают его сами.

export const TICKET_PREFIX = 'SUP-';

/** "SUP-1042". */
export const formatTicketRef = (number: number): string => `${TICKET_PREFIX}${number}`;

/** Адрес обращения без языка: у сотрудника /agent/tickets/SUP-1042, у клиента /tickets/SUP-1042. */
export const ticketPath = (number: number, zone: 'agent' | 'client' = 'agent'): string =>
  `${zone === 'agent' ? '/agent' : ''}/tickets/${formatTicketRef(number)}`;

/** Поиск по полному номеру. В списке обращений допустимы также только цифры. */
export function ticketSearchNumber(query: string, allowBare = false): number | null {
  const q = query.trim().toUpperCase();
  const digits = q.startsWith(TICKET_PREFIX) ? q.slice(TICKET_PREFIX.length) : allowBare ? q : '';
  return /^\d{1,12}$/.test(digits) && Number(digits) > 0 ? Number(digits) : null;
}
