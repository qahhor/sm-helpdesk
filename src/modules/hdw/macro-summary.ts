import type { MacroAction } from './macro-schema';

// Модуль hdw: пункт меню макросов на странице обращения (HDW1, находки Б5 и У6). Чистый файл без базы.
// Сотрудник видит, что сделает макрос, до запуска: виды действий второй строкой. Макрос, который закрывает обращение
// или передаёт его на другую линию, спрашивает подтверждение: отменить это одним нажатием нельзя.

/** Что спросить перед запуском: close (закроет обращение), queue (передаст на другую линию), null (ничего). */
export type MacroConfirm = 'close' | 'queue' | null;
export type MacroMenuItem = { macroId: string; name: string; actions: string[]; confirm: MacroConfirm };

export function macroMenuItem(macro: { macroId: string; name: string; actions: readonly MacroAction[] }): MacroMenuItem {
  const actions = [...new Set(macro.actions.map((item) => (item.action === 'assign_me' ? 'assign' : item.action)))];
  const closes = macro.actions.some((item) => item.action === 'set_status' && item.status === 'closed');
  const moves = macro.actions.some((item) => item.action === 'set_queue');
  return { macroId: macro.macroId, name: macro.name, actions, confirm: closes ? 'close' : moves ? 'queue' : null };
}
