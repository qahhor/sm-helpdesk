import 'server-only';
import { logEvent } from '@/lib/log';
import { HdtError } from './error';

// Общие проверки точек входа модуля hdt (HDT2, К25): раньше каждая точка держала свою копию, часть бросала
// Error с текстом, часть HdtError.

/** Точка входа только для сотрудника. */
export function requireStaff(ctx: { actor?: { type?: string } } | null | undefined): void {
  if (ctx?.actor?.type !== 'staff') throw new HdtError('forbidden');
}

/** Задача фонового процесса: только система. */
export function requireSystem(actor: { type?: string } | null | undefined): void {
  if (actor?.type !== 'system') throw new HdtError('forbidden');
}

/**
 * Перехват сбоя, который не должен отменять основное действие: запись в журнал работы вместо тишины (HDT2, К24).
 * Возвращает запасное значение.
 */
export function logFailure<T>(event: string, fallback: T): (error: unknown) => T {
  return (error) => {
    logEvent('warn', event, { error: error instanceof Error ? error.message : 'ошибка' });
    return fallback;
  };
}
