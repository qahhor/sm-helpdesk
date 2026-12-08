// Итоги ошибок действий с группами Telegram на экране каналов (веха C2; веха CA, CH-55). Показывает их раздел групп
// (GroupsSection) по ключам agent.settings.channels.groups.errors. Telegram не ответил на getChatMember при привязке:
// свой итог "повторите позже" (проверка 08.12.2026), а не "группа уже привязана или бот удалён".

export const GROUP_ERRORS = new Set(['group_unavailable', 'group_forbidden', 'group_bot_admin', 'group_telegram_unavailable']);

/** Код ошибки модуля hdh в итог для адреса страницы (error=...). */
export function groupErrorOutcome(code: string): string {
  if (code === 'forbidden') return 'group_forbidden';
  if (code === 'group_bot_admin') return 'group_bot_admin';
  if (code === 'telegram_unavailable') return 'group_telegram_unavailable';
  return 'group_unavailable';
}
