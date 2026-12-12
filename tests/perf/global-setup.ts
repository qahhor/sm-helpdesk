import type { TestProject } from 'vitest/node';
import setup from '../integration/setup/global-setup';

// Замер (план M9-prep, задача 4): база с настройками памяти и статистики запросов из compose.prod.yaml (сервер 8 ГБ),
// иначе замер сравнивает портал с образом PostgreSQL по умолчанию. Переменная PG_SETTINGS задаёт свои значения.
export default function perfSetup(project: TestProject) {
  process.env.PG_SETTINGS ??= 'shared_buffers=1GB effective_cache_size=3GB work_mem=16MB maintenance_work_mem=256MB max_connections=100 random_page_cost=1.1 effective_io_concurrency=200 jit=off';
  // Пороги по стенным часам проверяются только здесь (tests/integration/helpers/timing.ts; проверка качества, Q10).
  process.env.HUB_PERF_ASSERT = '1';
  return setup(project);
}
