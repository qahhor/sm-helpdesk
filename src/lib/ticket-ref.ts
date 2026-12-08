// Номер обращения для людей (FR-TK-05): SUP-1042. Одно место для префикса на весь интерфейс (план U1, решение 7;
// решение 0298). Модуль обращений берёт тот же помощник (src/modules/hdt/util.ts, formatNumber). Тексты писем и бота
// со своим форматом ([SUP-1042] в теме письма) собирают его сами.

export const TICKET_PREFIX = 'SUP-';

/** "SUP-1042". */
export const formatTicketRef = (number: number): string => `${TICKET_PREFIX}${number}`;

/** Адрес обращения без языка: у сотрудника /agent/tickets/SUP-1042, у клиента /tickets/SUP-1042. */
export const ticketPath = (number: number, zone: 'agent' | 'client' = 'agent'): string =>
  `${zone === 'agent' ? '/agent' : ''}/tickets/${formatTicketRef(number)}`;
