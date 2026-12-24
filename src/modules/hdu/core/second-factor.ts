import 'server-only';
import { isLiveAddress } from '@/env';
import { readSetting } from '@/modules/hdc/api';
import { STAFF_SECOND_FACTOR_SETTING } from '../pref';

// Модуль hdu, слой core: общая настройка "Второй фактор для сотрудников" (решение 0512).
// Нет строки настройки: второй фактор выключен (решение владельца 14.12.2026). Значение не кешируется: переключение
// действует на следующем запросе.
// На рабочем адресе второй фактор обязателен всегда, настройка действует только в разработке и тестах (решение 0656).

/** Второй фактор обязателен независимо от настройки: портал на рабочем адресе. */
export function staffSecondFactorEnforced(): boolean {
  return isLiveAddress();
}

/** Нужен ли сотрудникам код второго фактора при входе. */
export async function staffSecondFactorRequired(): Promise<boolean> {
  return staffSecondFactorEnforced() || (await readSetting(STAFF_SECOND_FACTOR_SETTING)) === true;
}
