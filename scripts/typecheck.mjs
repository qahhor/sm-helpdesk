// Проверка типов с явным пределом кучи (scripts/heap.mjs). Запускает tsc из пакета typescript тем же Node.js.
// Использование: node scripts/typecheck.mjs [ключи tsc]. Типы маршрутов создаёт заранее scripts/next.mjs typegen.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { TYPECHECK_HEAP_MB } from './heap.mjs';

const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
const result = spawnSync(process.execPath, [`--max-old-space-size=${TYPECHECK_HEAP_MB}`, tsc, '--noEmit', ...process.argv.slice(2)], { stdio: 'inherit' });
process.exit(result.status ?? 1);
