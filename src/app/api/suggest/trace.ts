import 'server-only';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { channel } from 'node:diagnostics_channel';
import { appendFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const allowed = new Set([
  'authorize', 'rateLimits', 'parallel', 'hybridSearchTx', 'noteShown', 'noteSuggestOutcome',
]);

// Только локальный Playwright. Включение и место записи определяет процесс сервера.
// Настройки, заголовки и параметры запроса не передаются из HTTP в журнал.
export function createWidgetTrace(env: Record<string, string | undefined>) {
  if (env.PERF_SUGGEST_DETAILS !== '1' || env.HUB_URL !== 'http://localhost:3100' ||
      env.HUB_TEST_CHANNEL !== '1' || env.AI_STUB !== '1' || env.MAIL_TRANSPORT !== 'file' || !env.MAIL_FILE_DIR) return null;
  const db = URL.parse(env.DATABASE_URL_APP ?? '');
  if (!db || !['127.0.0.1', 'localhost', '[::1]'].includes(db.hostname) ||
      db.pathname !== '/' + (env.E2E_DB_NAME || 'hub_e2e')) return null;

  const file = join(dirname(env.MAIL_FILE_DIR), 'srch1-http.jsonl');
  const storage = new AsyncLocalStorage<Record<string, number>>();
  const collect = (event: unknown) => {
    const stages = storage.getStore();
    if (!stages || !event || typeof event !== 'object' || !('stage' in event) || !('ms' in event)) return;
    const { stage, ms } = event;
    if (typeof stage === 'string' && allowed.has(stage) && typeof ms === 'number' && Number.isFinite(ms) && ms >= 0) {
      stages[stage] = ms;
    }
  };
  channel('hdu.embed.stage').subscribe(collect);
  channel('hdk.suggest.stage').subscribe(collect);

  return async (run: (identify: (body: unknown) => void) => Promise<Response>) => {
    const stages = {};
    let id: string | undefined;
    const response = await storage.run(stages, () => run(body => {
      // Обработчик вызывает дополнение только после авторизации и проверки схемы подсказки.
      if (body && typeof body === 'object' && 'sessionId' in body && typeof body.sessionId === 'string') {
        id = createHash('sha256').update(body.sessionId).digest('hex');
      }
    }));
    // Пропуск увидит сверка в Playwright. Ошибка записи не меняет ответ приложения.
    if (id) await appendFile(file, JSON.stringify({ id, stages }) + '\n').catch(() => undefined);
    return response;
  };
}
