// Модуль hdu: HRM Verifix (план INT1, шаг INT1-6, решение 0436). Интерфейс общий для настоящей реализации и заглушки.
// Из HRM берутся только дни "на работе / нет на работе" с плановыми минутами; причина отсутствия не передаётся.

export type HrmWorkday = { employeeId: number; day: string; atWork: boolean; plannedMinutes: number | null };

/** Показатели сотрудника за месяц для выгрузки в Verifix: те же числа, что в подразделе "Сотрудники". */
export type HrmKpiRow = {
  employeeId: number;
  assigned: number;
  resolved: number;
  firstResponseCount: number;
  firstResponseMedianMinutes: number | null;
  firstResponsePercent: number | null;
  resolutionPercent: number | null;
  csatCount: number;
  csatAverage: number | null;
  reopened: number;
  replies: number;
  notes: number;
};

/**
 * not_connected: нет ключей; not_supported: метод Verifix ещё не известен (вопрос 6.7 плана INT1); unavailable: Verifix
 * не ответил; refused: отказ в доступе; bad_response: ответ не по договору.
 */
export type HrmFailure = 'not_connected' | 'not_supported' | 'unavailable' | 'refused' | 'bad_response';

export class HrmUnavailableError extends Error {
  constructor(readonly code: HrmFailure) {
    super(`HRM Verifix недоступен: ${code}`);
    this.name = 'HrmUnavailableError';
  }
}

export interface HrmDirectory {
  readonly enabled: boolean;
  /** Проверка ключей: токен и один известный метод (графики работы). */
  check(): Promise<void>;
  /** Дни сотрудников за период 'ГГГГ-ММ-ДД' включительно. */
  workdays(employeeIds: readonly number[], fromDay: string, toDay: string): Promise<HrmWorkday[]>;
  /** Отправка показателей за месяц 'ГГГГ-ММ'. */
  sendKpi(month: string, rows: readonly HrmKpiRow[]): Promise<void>;
}
