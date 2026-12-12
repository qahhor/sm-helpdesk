import { median, percent } from './metrics-util';

// Модуль hdt, слой util: показатели сотрудников (план INT1, шаг INT1-1, решение 0431). Кто что видит, порог выборки
// и сборка строки из счётчиков. Базы здесь нет.

/** Меньше стольких случаев доля, медиана и средняя не показываются: по двум обращениям о человеке не судят. */
export const KPI_MIN_SAMPLE = 5;

/** all: все сотрудники; line: сотрудники своей линии (той же роли); self: только сам. */
export type KpiScope = 'all' | 'line' | 'self';

/**
 * Кто что видит: Customer Care и администратор всех, руководитель первой или второй линии свою линию, сотрудник
 * линии себя. Продукт обращения не ведёт и показателей сотрудников не видит; AI-сотрудник тоже.
 */
export function kpiScopeOf(role: string, isLead: boolean): KpiScope | null {
  if (role === 'care' || role === 'admin') return 'all';
  if (role === 'agent_l1' || role === 'agent_l2') return isLead ? 'line' : 'self';
  return null;
}

/** Значение только при выборке не меньше порога. */
export const sampled = <T>(value: T | null, count: number): T | null => (count >= KPI_MIN_SAMPLE ? value : null);

export type KpiRaw = {
  created: number;
  resolved: number;
  firstResponseTotal: number;
  firstResponseOk: number;
  resolutionTotal: number;
  resolutionOk: number;
  rated: number;
  csatAverage: number | null;
  csatHigh: number;
  reopened: number;
  replies: number;
  notes: number;
  /** Рабочие минуты от создания до первого ответа по обращениям, где первым ответил этот сотрудник. */
  firstResponseMinutes: readonly number[];
};

export type KpiRow = {
  /** Обращения периода, где сотрудник сейчас исполнитель. */
  assigned: number;
  resolved: number;
  firstResponse: { count: number; medianMinutes: number | null };
  firstResponseSla: { total: number; percent: number | null };
  resolutionSla: { total: number; percent: number | null };
  csat: { count: number; average: number | null; highPercent: number | null };
  /** Решённые и потом открытые заново; доля от решённых. */
  reopened: { count: number; percent: number | null };
  /** Публичные ответы сотрудника за период, без автоответов. */
  replies: number;
  /** Внутренние заметки сотрудника за период. */
  notes: number;
};

export function kpiRowOf(raw: KpiRaw): KpiRow {
  const firstCount = raw.firstResponseMinutes.length;
  return {
    assigned: raw.created,
    resolved: raw.resolved,
    firstResponse: { count: firstCount, medianMinutes: sampled(median(raw.firstResponseMinutes), firstCount) },
    firstResponseSla: { total: raw.firstResponseTotal, percent: sampled(percent(raw.firstResponseOk, raw.firstResponseTotal), raw.firstResponseTotal) },
    resolutionSla: { total: raw.resolutionTotal, percent: sampled(percent(raw.resolutionOk, raw.resolutionTotal), raw.resolutionTotal) },
    csat: { count: raw.rated, average: sampled(raw.csatAverage, raw.rated), highPercent: sampled(percent(raw.csatHigh, raw.rated), raw.rated) },
    reopened: { count: raw.reopened, percent: sampled(percent(raw.reopened, raw.resolved), raw.resolved) },
    replies: raw.replies,
    notes: raw.notes,
  };
}
