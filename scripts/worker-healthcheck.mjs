// Отметку пишет обработчик ops.heartbeat после успешной записи в БД.
// У процесса свой tmpfs. При запуске и начале остановки отметка удаляется.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** @param {string} value */
export function freshHeartbeat(value, now = Date.now()) {
  const at = Number(value);
  return Number.isSafeInteger(at) && at > 0 && at <= now && now - at < 180_000;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (!freshHeartbeat(readFileSync('/tmp/hub-worker-ready', 'utf8'))) process.exitCode = 1;
  } catch {
    process.exitCode = 1;
  }
}
