import type { BillingLicence } from '../schema';

// Модуль hdu: биллинг Smartup как внешний сервис (план INT1, шаг INT1-2, решение 0433). Интерфейс, настоящая
// реализация через сервер MCP Smartup (smartup.ts), заглушка (memory.ts), выключенная реализация без ключей
// (disabled.ts). Денег в типах нет: цены лицензий, ежемесячная сумма и долг отбрасываются при разборе ответа.

export type { BillingLicence } from '../schema';

/** Строка поиска установки. */
export type BillingInstanceSummary = {
  instanceId: number;
  name: string;
  code: string | null;
  stateName: string | null;
  categoryName: string | null;
  tin: string | null;
  url: string | null;
  /** Дата окончания последней лицензии: 'ГГГГ-ММ-ДД'. */
  licenceEndOn: string | null;
};

/** Установка целиком: то, что ложится в снимок hdu_org_billing. */
export type BillingInstance = BillingInstanceSummary & {
  stateCode: string | null;
  versionName: string | null;
  serverOnline: boolean | null;
  /** Клиент (юрлицо) установки в Smartup: по нему ищутся задачи клиента. */
  clientPersonId: number | null;
  salesManager: string | null;
  onboardingManager: string | null;
  responsibleManager: string | null;
  activityTypes: string | null;
  licences: BillingLicence[];
};

/** not_connected: нет адреса и токена; unavailable: Smartup не ответил; refused: инструмент отказал; bad_response: ответ не по договору. */
export type BillingFailure = 'not_connected' | 'unavailable' | 'refused' | 'bad_response';

export class BillingUnavailableError extends Error {
  constructor(readonly code: BillingFailure) {
    super(`Биллинг Smartup недоступен: ${code}`);
    this.name = 'BillingUnavailableError';
  }
}

export interface BillingDirectory {
  /** Подключён ли биллинг: без этого блока привязки на карточке нет. */
  readonly enabled: boolean;
  /** Поиск установки по названию или ИНН, не больше 20 строк. */
  search(query: string): Promise<BillingInstanceSummary[]>;
  /** Установка по идентификатору; нет такой: null. */
  read(instanceId: number): Promise<BillingInstance | null>;
}
