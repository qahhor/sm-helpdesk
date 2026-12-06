import 'server-only';
import { telegramUpdate } from '@/modules/hdn/api';
import { handleTelegramUpdate } from '@/modules/hdu/api/telegram';
import type { InboundEvent } from '../adapter';

// Модуль hdh, слой core: команды привязки и входа клиентского бота (веха C1, план C1, решение 3). /start с кодом,
// /login, /unlink, /lang и их кнопки, кнопки ответа Теза из уведомлений разбирает прежний обработчик hdu: те же
// функции и те же тексты, что до вехи C1. Он вызывается из фоновой задачи разбора не больше одного раза на событие:
// строка события отмечается разобранной до вызова, повтор задачи ничего не повторяет (вторая ссылка входа или
// "код недействителен" уже привязанному человеку были бы хуже пропущенного ответа).

const IDENTITY_COMMANDS = new Set(['login', 'unlink', 'lang']);
const IDENTITY_BUTTONS = new Set(['login', 'unlink', 'lang']);

/** Событие привязки, входа или языка: его разбирает прежний обработчик бота (решение 3). */
export function isIdentityEvent(ev: InboundEvent): boolean {
  if (ev.threadKind !== 'private') return false;
  if (ev.kind === 'command') return (ev.command?.name === 'start' && Boolean(ev.command.arg)) || IDENTITY_COMMANDS.has(ev.command?.name ?? '');
  if (ev.kind === 'button') {
    const data = ev.button?.data ?? '';
    return IDENTITY_BUTTONS.has(data) || data.startsWith('lang:') || data.startsWith('tz:');
  }
  return false;
}

/** Прежний обработчик бота для события привязки. Сбой отправки ответа он сам не превращает в ошибку. */
export async function runIdentityEvent(raw: unknown): Promise<void> {
  const parsed = telegramUpdate.safeParse(raw);
  if (!parsed.success) return;
  await handleTelegramUpdate(parsed.data);
}
