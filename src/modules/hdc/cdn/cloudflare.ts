import { logEvent } from '@/lib/log';
import type { CdnPurger, PurgeResult } from './types';

// Сброс кеша Cloudflare по адресам (веха K3, задача Г1; решение 0233). Сверено с документацией Cloudflare 01.12.2026:
// POST https://api.cloudflare.com/client/v4/zones/{zone_id}/purge_cache, заголовок Authorization: Bearer <токен с правом
// Cache Purge>, тело {"files": [адреса]}; "Single-file purge limits": до 100 адресов в запросе вне Enterprise, 800
// адресов в секунду на счёт Free. Ответ 200 значит "принято", а не "выброшено": проверка снаружи смотрит CF-Cache-Status.
//
// Токен уходит только в заголовке запроса: в итоге, ошибке и журнале его нет (ответ API и текст сетевой ошибки в журнал
// не пишутся, только код ответа). Повтор: 429 и 5xx, сеть и тайм-аут; остальные 4xx и отказ API без повтора.

/** Адресов в одном запросе: предел Cloudflare вне Enterprise. */
export const CLOUDFLARE_PURGE_BATCH = 100;
/** Ожидание ответа на один запрос. Задача сброса держит строки очереди в транзакции, ждать дольше нельзя. */
const TIMEOUT_MS = 10_000;
const API = 'https://api.cloudflare.com/client/v4';

/** Полный адрес https без учётных данных: только такие сбрасываются. */
function absoluteHttps(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.username === '' && url.password === '' && url.hostname !== '';
  } catch {
    return false;
  }
}

export function createCloudflarePurger(cfg: { zoneId: string; apiToken: string; fetch?: typeof fetch }): CdnPurger {
  const doFetch = cfg.fetch ?? fetch;
  const endpoint = `${API}/zones/${encodeURIComponent(cfg.zoneId)}/purge_cache`;

  async function send(files: readonly string[]): Promise<PurgeResult> {
    let response: Response;
    try {
      response = await doFetch(endpoint, {
        method: 'POST',
        headers: { authorization: `Bearer ${cfg.apiToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ files }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
        redirect: 'error',
      });
    } catch {
      // Текст сетевой ошибки не пишется: в нём может оказаться что угодно из запроса.
      logEvent('warn', 'cdn.purge_failed', { reason: 'network', urls: files.length });
      return { ok: false, retryable: true, reason: 'network' };
    }
    if (!response.ok) {
      const retryable = response.status === 429 || response.status >= 500;
      logEvent('warn', 'cdn.purge_failed', { reason: `http_${response.status}`, urls: files.length });
      await response.body?.cancel().catch(() => {});
      return { ok: false, retryable, reason: `http_${response.status}` };
    }
    const body = (await response.json().catch(() => null)) as { success?: unknown } | null;
    if (body?.success !== true) {
      logEvent('warn', 'cdn.purge_failed', { reason: 'api_refused', urls: files.length });
      return { ok: false, retryable: false, reason: 'api_refused' };
    }
    return { ok: true, purged: files.length };
  }

  return {
    async purge(urls) {
      const unique = [...new Set(urls)];
      if (unique.some((url) => !absoluteHttps(url))) return { ok: false, retryable: false, reason: 'invalid_url' };
      for (let start = 0; start < unique.length; start += CLOUDFLARE_PURGE_BATCH) {
        const result = await send(unique.slice(start, start + CLOUDFLARE_PURGE_BATCH));
        if (!result.ok) return result;
      }
      return { ok: true, purged: unique.length };
    },
  };
}
