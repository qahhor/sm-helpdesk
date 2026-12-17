import 'server-only';

// Код ошибки PostgreSQL (SQLSTATE) у ошибки базы. Внутри транзакции и точки сохранения Drizzle оборачивает ошибку
// базы в свою и кладёт исходную в cause, иногда в два слоя: код ищется по цепочке cause до трёх шагов (план HDK2, К14).

const DEPTH = 3;

/** SQLSTATE ошибки или её причины (до трёх слоёв cause); не ошибка базы: undefined. */
export function pgCodeOf(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth <= DEPTH && current && typeof current === 'object'; depth += 1) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}
