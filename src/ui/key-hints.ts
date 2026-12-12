// Подсказки клавиш рабочего места (план U2, шаг U2-4б; решение 0384; лист UX холста, решение владельца 12.12.2026):
// видны всегда, мелко и серым; сотрудник выключает их в профиле. Выбор хранится в куке на год, как тема: без
// миграции и без записи в базу.

export const KEY_HINTS_COOKIE = 'hub_key_hints';
/** Имя куки: на https с приставкой __Host- (ASVS 5.0.0, требования 3.3.1 и 3.3.3), на http без неё. */
export const keyHintsCookieName = (https: boolean): string => (https ? `__Host-${KEY_HINTS_COOKIE}` : KEY_HINTS_COOKIE);
export const KEY_HINTS_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/** Подсказки видны, пока сотрудник их не выключил. */
export function keyHintsOn(value: string | undefined): boolean {
  return value !== 'off';
}
