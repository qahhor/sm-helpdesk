import { expect, test } from 'vitest';
import { KPI_MIN_SAMPLE, kpiRowOf, kpiScopeOf, sampled } from '@/modules/hdt/staff-kpi-util';

// Показатели сотрудников (план INT1, шаг INT1-1, решение 0431): кто что видит и порог выборки. Чистые функции без базы.

test('кто что видит: Customer Care и администратор всех, руководитель линии свою линию, сотрудник себя, продукт ничего', () => {
  expect(kpiScopeOf('care', false)).toBe('all');
  expect(kpiScopeOf('admin', false)).toBe('all');
  expect(kpiScopeOf('agent_l1', true)).toBe('line');
  expect(kpiScopeOf('agent_l2', true)).toBe('line');
  expect(kpiScopeOf('agent_l1', false)).toBe('self');
  expect(kpiScopeOf('agent_l2', false)).toBe('self');
  expect(kpiScopeOf('product', false)).toBeNull();
  expect(kpiScopeOf('product', true)).toBeNull();
  expect(kpiScopeOf('agent_bot', false)).toBeNull();
});

test('порог выборки: меньше пяти случаев значение не показывается', () => {
  expect(KPI_MIN_SAMPLE).toBe(5);
  expect(sampled(80, 4)).toBeNull();
  expect(sampled(80, 5)).toBe(80);
  expect(sampled(0, 0)).toBeNull();
});

test('строка показателей: доли, медиана и открытые заново от решённых', () => {
  const row = kpiRowOf({
    created: 10,
    resolved: 8,
    firstResponseTotal: 10,
    firstResponseOk: 9,
    resolutionTotal: 8,
    resolutionOk: 6,
    rated: 5,
    csatAverage: 4.4,
    csatHigh: 4,
    reopened: 2,
    replies: 31,
    notes: 7,
    firstResponseMinutes: [5, 10, 15, 20, 100],
  });
  expect(row).toEqual({
    assigned: 10,
    resolved: 8,
    firstResponse: { count: 5, medianMinutes: 15 },
    firstResponseSla: { total: 10, percent: 90 },
    resolutionSla: { total: 8, percent: 75 },
    csat: { count: 5, average: 4.4, highPercent: 80 },
    reopened: { count: 2, percent: 25 },
    replies: 31,
    notes: 7,
  });
});

test('строка с малой выборкой: числа есть, доли и средние скрыты', () => {
  const row = kpiRowOf({
    created: 3,
    resolved: 2,
    firstResponseTotal: 3,
    firstResponseOk: 3,
    resolutionTotal: 2,
    resolutionOk: 2,
    rated: 1,
    csatAverage: 5,
    csatHigh: 1,
    reopened: 0,
    replies: 4,
    notes: 0,
    firstResponseMinutes: [12, 30],
  });
  expect(row.assigned).toBe(3);
  expect(row.firstResponse).toEqual({ count: 2, medianMinutes: null });
  expect(row.firstResponseSla).toEqual({ total: 3, percent: null });
  expect(row.resolutionSla).toEqual({ total: 2, percent: null });
  expect(row.csat).toEqual({ count: 1, average: null, highPercent: null });
  expect(row.reopened).toEqual({ count: 0, percent: null });
});
