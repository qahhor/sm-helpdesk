import type { HrmDirectory, HrmKpiRow, HrmWorkday } from './types';
import { HrmUnavailableError } from './types';

// Модуль hdu: заглушка HRM для тестов и стенда (план INT1, решение 0436). days задаёт дни, sent копит отправки KPI.

export class MemoryHrm implements HrmDirectory {
  readonly enabled = true;
  readonly days: HrmWorkday[] = [];
  readonly sent: { month: string; rows: HrmKpiRow[] }[] = [];
  failWith: 'unavailable' | 'refused' | 'not_supported' | null = null;

  async check(): Promise<void> {
    if (this.failWith) throw new HrmUnavailableError(this.failWith);
  }

  async workdays(employeeIds: readonly number[], fromDay: string, toDay: string): Promise<HrmWorkday[]> {
    if (this.failWith) throw new HrmUnavailableError(this.failWith);
    const ids = new Set(employeeIds);
    return this.days.filter((day) => ids.has(day.employeeId) && day.day >= fromDay && day.day <= toDay);
  }

  async sendKpi(month: string, rows: readonly HrmKpiRow[]): Promise<void> {
    if (this.failWith) throw new HrmUnavailableError(this.failWith);
    this.sent.push({ month, rows: [...rows] });
  }
}
