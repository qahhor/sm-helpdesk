// Запуск команд Next.js с выключенной телеметрией.
// Внешние сервисы подключаются только по решению владельца продукта (CLAUDE.md),
// а переменная должна быть задана до старта любого процесса Next.js.
// Использование: node scripts/next.mjs dev | build | typegen
import { rmSync } from 'node:fs';
import { withHeapLimit } from './heap.mjs';

process.env.NEXT_TELEMETRY_DISABLED = '1';
if (process.argv[2] === 'build') {
  process.env.HUB_STATIC_BR = '1';
  // next build проверяет типы в дочернем процессе, он наследует окружение. Причина предела: scripts/heap.mjs.
  process.env.NODE_OPTIONS = withHeapLimit(process.env.NODE_OPTIONS);
}

// Типы маршрутов, оставшиеся от `next dev`, устаревают при удалении страниц и ломают проверку типов.
if (process.argv[2] === 'typegen') rmSync('.next/dev/types', { recursive: true, force: true });

await import('next/dist/bin/next');
