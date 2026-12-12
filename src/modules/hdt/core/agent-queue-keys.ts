import 'server-only';

// Ключи очередей и сортировок рабочего места (FR-AG-01, FR-AG-18). Без базы: их берут схемы входа и экраны.

// after_ai и ai_waiting (план M5b, задача 8, решение 19; FR-AG-19): переданное помощником, по которому сотрудник ещё
// не ответил, и обращения, где помощник ответил, а клиент молчит.
// sales: линия продаж (EXT1-5, решение 0348).
export const QUEUE_KEYS = ['new', 'mine', 'after_ai', 'ai_waiting', 'l2', 'sales', 'waiting', 'development', 'breached', 'all'] as const;
export type QueueKey = (typeof QUEUE_KEYS)[number];
export const QUEUE_SORTS = ['sla', 'client_waiting', 'updated'] as const;
export type QueueSort = (typeof QUEUE_SORTS)[number];

/**
 * Очереди в колонке рабочего места по роли (EXT1-5, решение 0348): продажи видят свою линию, "Мои", ожидание клиента,
 * просроченные и все свои; первая и вторая линия не видят очереди продаж; care, администратор и product видят все.
 */
export function queueKeysFor(role: string): readonly QueueKey[] {
  if (role === 'sales') return ['sales', 'mine', 'waiting', 'breached', 'all'];
  if (role === 'agent_l1' || role === 'agent_l2') return QUEUE_KEYS.filter((key) => key !== 'sales');
  return QUEUE_KEYS;
}
