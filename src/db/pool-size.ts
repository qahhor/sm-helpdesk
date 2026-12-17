import 'server-only';

// Размер пулов соединений с базой и бюджет соединений (аудит 23.11.2026, находка O6; решение 0039).
// У процесса портала два пула (роль приложения и роль входа) и соединения очереди задач. При двух копиях портала
// сумма не должна занимать больше 60% предела базы: остальное нужно миграциям, копиям и работам администратора.

/** Размер пула роли приложения по умолчанию. Меняется переменной DB_POOL_MAX. */
export const DEFAULT_POOL_MAX = 10;
/**
 * Размер пула роли входа hub_auth по умолчанию (план AU2, И4-2; аудит 16.12.2026, P2). Запросы входа короткие: чтение
 * сессии и таблиц идентичности. Свой маленький пул вместо второго пула размером с пул приложения: две копии портала
 * укладываются в бюджет без урезания пула приложения. Меняется переменной DB_AUTH_POOL_MAX.
 */
export const DEFAULT_AUTH_POOL_MAX = 4;
/** Соединения очереди задач: портал только ставит задачи, фоновый процесс их выполняет (hdc/jobs.ts). */
const QUEUE_SENDER = 2;
const QUEUE_WORKER = 5;

/** Размер пула приложения из окружения или значение по умолчанию. */
export function poolMaxOf(value: number | undefined): number {
  return value ?? DEFAULT_POOL_MAX;
}

/** Размер пула входа из окружения или значение по умолчанию. */
export function authPoolMaxOf(value: number | undefined): number {
  return value ?? DEFAULT_AUTH_POOL_MAX;
}

/** Сколько соединений с базой могут занять процессы портала при таком числе копий и размере пулов. */
export function connectionsFor(setup: { webReplicas: number; workers: number; poolMax: number; authPoolMax: number }): number {
  const perProcess = setup.poolMax + setup.authPoolMax;
  return setup.webReplicas * (perProcess + QUEUE_SENDER) + setup.workers * (perProcess + QUEUE_WORKER);
}
