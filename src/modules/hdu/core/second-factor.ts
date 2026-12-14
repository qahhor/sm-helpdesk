import 'server-only';
import { readSetting } from '@/modules/hdc/api';
import { STAFF_SECOND_FACTOR_SETTING } from '../pref';

// Модуль hdu, слой core: общая настройка "Второй фактор для сотрудников" (решение 0512).
// Нет строки настройки: второй фактор выключен (решение владельца 14.12.2026). Значение не кешируется: переключение
// действует на следующем запросе.

/** Нужен ли сотрудникам код второго фактора при входе. */
export async function staffSecondFactorRequired(): Promise<boolean> {
  return (await readSetting(STAFF_SECOND_FACTOR_SETTING)) === true;
}
