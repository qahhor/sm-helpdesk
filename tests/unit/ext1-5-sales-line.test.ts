import { expect, test, vi } from 'vitest';
import { canTakeTicket, assigneeChoice } from '@/app/[locale]/(agent)/agent/tickets/[number]/ticket-layout';
import { queueKeysFor } from '@/modules/hdt/core/agent-queue-keys';
import { lineOf, LINES } from '@/modules/hdt/metrics-util';
import { canHandleLine, QUEUES, SALES_SLA_DEFAULT_MIN, STAFF_WRITE_ROLES } from '@/modules/hdt/pref';
import { HUMAN_STAFF_ROLES } from '@/modules/hdu/pref';
import { DEFAULT_ROLE_LEVELS, KB_SPACE_ROLES } from '@/modules/hdk/pref';

vi.mock('@/db/with-actor', () => ({ withActor: vi.fn() }));
const { salesSwitch, DEFAULT_PROFILE } = await import('@/modules/hdh/core/widgets');

// Линия и роль "Продажи" (EXT1-5, решение 0348): кто какую линию ведёт, какие очереди видит, как профиль канала с
// назначением "Продажи" направляет обращения и как линия продаж считается в показателях.

test('роль и линия продаж есть в перечнях', () => {
  expect(QUEUES).toContain('sales');
  expect(HUMAN_STAFF_ROLES).toContain('sales');
  expect(STAFF_WRITE_ROLES).toContain('sales');
  expect(KB_SPACE_ROLES).toContain('sales');
  // Продажи читают все три пространства по умолчанию, в том числе внутреннее (ответ владельца 3).
  expect([DEFAULT_ROLE_LEVELS.help.sales, DEFAULT_ROLE_LEVELS.clients.sales, DEFAULT_ROLE_LEVELS.internal.sales]).toEqual([1, 1, 1]);
  expect(SALES_SLA_DEFAULT_MIN).toBe(15);
});

test('кто ведёт какую линию', () => {
  const matrix = Object.fromEntries(
    ['agent_l1', 'agent_l2', 'care', 'admin', 'sales', 'product'].map((role) => [role, QUEUES.filter((queue) => canHandleLine(role, queue))]),
  );
  expect(matrix).toEqual({
    agent_l1: ['l1', 'l2', 'care'],
    agent_l2: ['l1', 'l2', 'care'],
    care: ['l1', 'l2', 'care', 'sales'],
    admin: ['l1', 'l2', 'care', 'sales'],
    sales: ['sales'],
    product: [],
  });
});

test('очереди рабочего места по ролям', () => {
  expect(queueKeysFor('sales')).toEqual(['sales', 'mine', 'waiting', 'breached', 'all']);
  expect(queueKeysFor('agent_l1')).not.toContain('sales');
  expect(queueKeysFor('agent_l2')).not.toContain('sales');
  expect(queueKeysFor('care')).toContain('sales');
  expect(queueKeysFor('admin')).toContain('sales');
});

test('страница обращения: взять и назначить в линии продаж', () => {
  const dev = ['agent_l2', 'care', 'admin'];
  expect(canTakeTicket({ canWrite: true, me: 'u1', assigneeId: null, line: 'sales', role: 'sales', developmentRoles: dev })).toBe(true);
  const staff = [
    { userId: 'a', role: 'agent_l1' },
    { userId: 'b', role: 'agent_l2' },
    { userId: 'c', role: 'care' },
    { userId: 'd', role: 'admin' },
    { userId: 'e', role: 'sales' },
  ];
  expect(assigneeChoice({ canWrite: true, line: 'sales', role: 'sales', assignable: staff, developmentRoles: dev }).options.map((s) => s.userId)).toEqual(['c', 'd', 'e']);
  expect(assigneeChoice({ canWrite: true, line: 'l1', role: 'agent_l1', assignable: staff, developmentRoles: dev }).options.map((s) => s.userId)).toEqual(['a', 'b', 'c', 'd']);
});

test('назначение "Продажи" в профиле канала ставит очередь продаж и выключает AI один раз', () => {
  const before = { ...DEFAULT_PROFILE };
  expect(salesSwitch(before, { ...before, purpose: 'sales' })).toEqual({ ...before, purpose: 'sales', queue: 'sales', aiEnabled: false });
  // Очередь, выбранная администратором не первой линией, остаётся.
  expect(salesSwitch(before, { ...before, purpose: 'sales', queue: 'care' })).toMatchObject({ queue: 'care', aiEnabled: false });
  // Уже продажи: администратор может снова включить AI или выбрать первую линию.
  const sales = { ...before, purpose: 'sales' as const, queue: 'sales' as const, aiEnabled: false };
  expect(salesSwitch(sales, { ...sales, aiEnabled: true, queue: 'l1' })).toEqual({ ...sales, aiEnabled: true, queue: 'l1' });
  expect(salesSwitch(before, { ...before, purpose: 'partners' })).toEqual({ ...before, purpose: 'partners' });
});

test('в показателях линия продаж своя', () => {
  expect(LINES).toContain('sales');
  expect(lineOf('sales', 'in_progress')).toBe('sales');
  expect(lineOf('l1', 'in_progress')).toBe('first');
});
