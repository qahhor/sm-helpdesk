import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Воркеры интеграционных тестов: по одному на ядро, не больше четырёх (замеры в docs/plans/W14-run-speed-report.md).
// HUB_TEST_WORKERS задаёт своё число; 1 возвращает прогон по одному файлу в одной базе.
// Сценарии shell сервера (резервная копия, журнал базы, выкладка) нужны bash с flock и путями POSIX: на Windows они не
// работают и проверяются только на CI (Ubuntu). Пропуск виден в сводке прогона: строка "пропущено на Windows" ниже
// (план AU2, И3-3; аудит 16.12.2026, D1).
const POSIX_ONLY = ['tests/unit/backup-script.test.ts', 'tests/unit/deploy-script.test.ts', 'tests/unit/wal-scripts.test.ts'];
const onWindows = process.platform === 'win32';
if (onWindows) console.warn(`Пропущено на Windows (только CI): ${POSIX_ONLY.join(', ')}`);

const integrationWorkers = Math.max(1, Number(process.env.HUB_TEST_WORKERS) || Math.min(4, availableParallelism()));

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      // Настоящий пакет бросает ошибку вне сервера Next.js.
      'server-only': fileURLToPath(new URL('./tests/stubs/server-only.ts', import.meta.url)),
    },
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          environment: 'node',
          // В Vitest 5.1.2 на Windows повторный запуск из дискового кэша пропускает
          // vi.mock('next-intl/server') в u2-notifications-filter. Проверять два запуска подряд.
          fsModuleCache: !onWindows,
          include: ['tests/unit/**/*.test.{ts,tsx}'],
          exclude: onWindows ? POSIX_ONLY : [],
          // Тесты, которые разбирают все исходники, на занятой машине идут до шести секунд: с пределом по умолчанию
          // (5 секунд) каждый полный прогон падал на новой паре таких тестов (24 и 25.12.2026).
          testTimeout: 20_000,
        },
      },
      {
        extends: true,
        test: {
          name: 'integration',
          environment: 'node',
          include: ['tests/integration/**/*.test.ts'],
          // Один сервер PostgreSQL на весь прогон, своя база на каждого воркера (план W14): globalSetup применяет
          // миграции один раз и создаёт базы воркеров копией, worker-env.ts выбирает базу воркера. Файлы идут
          // параллельно, тесты внутри файла по очереди.
          globalSetup: ['tests/integration/setup/global-setup.ts'],
          setupFiles: ['tests/integration/setup/worker-env.ts', 'tests/integration/setup/each.ts'],
          sequence: { setupFiles: 'list' },
          maxWorkers: integrationWorkers,
          testTimeout: 30_000,
          hookTimeout: 120_000,
        },
      },
      {
        // Проверочный набор поиска (ТЗ 15.4; план M5, задача 11): pnpm eval:search. Не входит в CI: отчёт, а не проверка.
        extends: true,
        test: {
          name: 'eval',
          environment: 'node',
          include: ['tests/eval/**/*.test.ts'],
          globalSetup: ['tests/integration/setup/global-setup.ts'],
          setupFiles: ['tests/integration/setup/worker-env.ts', 'tests/integration/setup/each.ts'],
          sequence: { setupFiles: 'list' },
          fileParallelism: false,
          testTimeout: 600_000,
          hookTimeout: 900_000,
        },
      },
      {
        // Замеры под нагрузкой (FR-SOL-14): не входят в CI, запуск pnpm exec vitest run --project perf.
        extends: true,
        test: {
          name: 'perf',
          environment: 'node',
          // Вместе с замерами идут интеграционные файлы с порогами по времени (проверка качества, Q10): в проекте
          // integration их пороги только печатаются, здесь проверяются.
          include: [
            'tests/perf/**/*.test.ts',
            'tests/integration/hda-agent-plans.test.ts',
            'tests/integration/hdk-suggest.test.ts',
            'tests/integration/hda-code-review.test.ts',
            'tests/integration/metrics.test.ts',
            'tests/integration/hdi-notices.test.ts',
          ],
          globalSetup: ['tests/perf/global-setup.ts'],
          setupFiles: ['tests/integration/setup/worker-env.ts', 'tests/integration/setup/each.ts'],
          sequence: { setupFiles: 'list' },
          fileParallelism: false,
          testTimeout: 300_000,
          hookTimeout: 900_000,
        },
      },
    ],
  },
});
