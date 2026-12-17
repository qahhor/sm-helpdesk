// Разбор ошибок PostgreSQL (HDA2, К11; решение 0568): драйвер кладёт ошибку базы в cause ошибки-обёртки. Один помощник
// вместо копий в модулях. Без зависимостей: годится и web, и фоновому процессу.

type DbErrorShape = { code?: unknown; constraint?: unknown; cause?: unknown };

/** Ошибка базы: сама ошибка или её cause, если у той есть код. */
function dbError(error: unknown): DbErrorShape | null {
  if (typeof error !== 'object' || error === null) return null;
  const own = error as DbErrorShape;
  if (typeof own.code === 'string') return own;
  const cause = own.cause;
  return typeof cause === 'object' && cause !== null ? (cause as DbErrorShape) : null;
}

/** Имя нарушенного ограничения: своё или из cause. */
export function constraintOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const own = (error as DbErrorShape).constraint;
  if (typeof own === 'string') return own;
  const cause = (error as DbErrorShape).cause;
  const inner = typeof cause === 'object' && cause !== null ? (cause as DbErrorShape).constraint : undefined;
  return typeof inner === 'string' ? inner : undefined;
}

/** Нарушение уникальности (23505); с constraint: только этого ограничения. */
export function isUniqueViolation(error: unknown, constraint?: string): boolean {
  const e = dbError(error);
  if (e?.code !== '23505') return false;
  return constraint === undefined || e.constraint === constraint;
}
