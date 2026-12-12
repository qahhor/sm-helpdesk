// Начальный экран страницы мобильного приложения /{язык}/m/report (план MOB1, задача 1). Приложение Smartup открывает
// нужную вкладку адресом: ?mode=help, ?mode=whats-new, ?mode=chat или ?mode=ticket&n=<номер> (нажатие на push об
// ответе). Номер только целое положительное число до 2^31; чужое обращение не откроется: доступ проверяет API виджета.

export type MobileStart = { name: 'report' | 'help' | 'whatsNew' | 'chat' | 'tickets' } | { name: 'ticket'; number: number };

type Query = Record<string, string | string[] | undefined>;

const NUMBER = /^[1-9][0-9]{0,9}$/;
const MAX_NUMBER = 2 ** 31 - 1;

function ticketNumber(raw: string | string[] | undefined): number | null {
  if (typeof raw !== 'string' || !NUMBER.test(raw)) return null;
  const value = Number(raw);
  return value <= MAX_NUMBER ? value : null;
}

export function mobileStartView(query: Query): MobileStart {
  switch (query.mode) {
    case 'help':
      return { name: 'help' };
    case 'whats-new':
      return { name: 'whatsNew' };
    case 'chat':
      return { name: 'chat' };
    case 'ticket': {
      const number = ticketNumber(query.n);
      return number === null ? { name: 'tickets' } : { name: 'ticket', number };
    }
    default:
      return { name: 'report' };
  }
}
