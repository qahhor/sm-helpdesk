import 'server-only';
import { inArray, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { type SystemActor, withActor } from '@/db/with-actor';

// Модуль hdc: ночные очистки пачками (план HDC1, шаг 3; сводка разбора модулей 2.3). Каждая пачка своей короткой
// транзакцией системы: нет долгой блокировки и одной большой транзакции, а в процесс возвращается только число строк.

/** Строк в одной пачке по умолчанию. */
export const CLEANUP_BATCH = 5000;
/** Пачек за один запуск по умолчанию: остаток удалит следующая ночь. */
export const CLEANUP_MAX_BATCHES = 100;

export type CleanupTarget = {
  table: PgTable;
  /** Первичный ключ таблицы: пачка выбирается по нему. */
  id: PgColumn;
  /** Какие строки удалять. Политика базы всё равно пропускает только разрешённое системе. */
  where: SQL | undefined;
};

/**
 * Удаляет строки пачками по batch, не больше maxBatches пачек. Неполная пачка заканчивает очистку. Возвращает число
 * удалённых строк. Удаляет только системный актор.
 */
export async function deleteInBatches(actor: SystemActor, target: CleanupTarget, opts: { batch?: number; maxBatches?: number } = {}): Promise<number> {
  if (actor?.type !== 'system') throw new Error('Очистку пачками выполняет только система');
  const batch = Math.max(1, opts.batch ?? CLEANUP_BATCH);
  const maxBatches = Math.max(1, opts.maxBatches ?? CLEANUP_MAX_BATCHES);
  let total = 0;
  for (let n = 0; n < maxBatches; n++) {
    const removed = await withActor(actor, (tx) =>
      tx.delete(target.table).where(inArray(target.id, tx.select({ id: target.id }).from(target.table).where(target.where).limit(batch))),
    );
    const count = removed.rowCount ?? 0;
    total += count;
    if (count < batch) break;
  }
  return total;
}
