/**
 * Имя базы воркера по номеру пула Vitest (VITEST_POOL_ID, от 1 до maxWorkers; план W14, мера 1). Воркер 1 работает
 * в базе hub, куда применяются миграции; базы остальных создаёт global-setup.ts её копией.
 */
export function workerDatabase(poolId: number): string {
  return poolId <= 1 ? 'hub' : `hub_w${poolId}`;
}
