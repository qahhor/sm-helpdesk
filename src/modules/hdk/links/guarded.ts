import { BlockedAddressError, createGuardedFetch, hostOf, type Resolve } from '@/security/outbound';
import type { LinkProbe, ProbeResult } from './types';

// Настоящая проба внешней ссылки (веха K5, задача 12; UX-W-19, K-T6; ответ владельца 0245, решение 0243). Только через
// общий сетевой слой src/security/outbound.ts: только https, имя узла проверяется в момент соединения, внутренний адрес
// (частная сеть, петля, служебный адрес облака, IPv4 внутри IPv6) отклоняется до соединения, учётная запись в адресе
// отклоняется, переадресации не выполняются. Запрос HEAD без тела, срок timeoutMs (5 секунд), не чаще одного запроса
// за perHostIntervalMs (1 секунда) на узел. Какие домены вообще проверять (kb.allowed_domains), решает вызывающий.
//
// Коды: 2xx ok; 3xx redirect с узлом назначения; 404 и 410 broken; 405 и 501 (сервер не принимает HEAD) ok: страница
// отвечает, а GET с телом владелец не разрешал; 401 и 403 ok: страница есть, нужен вход; 429, 5xx и прочие unreachable.
// Две неудачи подряд превращает в broken вызывающий по прежнему итогу.

export type GuardedLinkProbeConfig = {
  /** Только тесты: http и https на localhost и 127.0.0.1 (сервер теста). На стендах всегда false. */
  allowLoopback: boolean;
  timeoutMs: number;
  /** Пауза между запросами к одному узлу; по умолчанию 1000 мс. */
  perHostIntervalMs?: number;
  /** Разрешение имён (тесты подменяют ответ DNS). */
  resolve?: Resolve;
  /** Часы очереди узла (тесты подменяют, чтобы не мерить настоящее время; план MR2, пункт Н). */
  clock?: { now: () => number; sleep: (ms: number) => Promise<void> };
};

const BLOCKED: ProbeResult = { state: 'blocked', httpStatus: null, locationHost: null };
const UNREACHABLE: ProbeResult = { state: 'unreachable', httpStatus: null, locationHost: null };
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function stateOf(status: number): ProbeResult['state'] {
  if (status >= 200 && status < 300) return 'ok';
  if (status >= 300 && status < 400) return 'redirect';
  if (status === 404 || status === 410) return 'broken';
  if (status === 401 || status === 403 || status === 405 || status === 501) return 'ok';
  return 'unreachable';
}

/** Узел адреса переадресации относительно исходного адреса; неразборчивый адрес: null. */
function locationHostOf(location: string | null, base: URL): string | null {
  if (!location) return null;
  try {
    return hostOf(new URL(location, base)) || null;
  } catch {
    return null;
  }
}

export function createGuardedLinkProbe(cfg: GuardedLinkProbeConfig): LinkProbe {
  const fetchGuarded = createGuardedFetch({ allowLoopback: cfg.allowLoopback, ...(cfg.resolve ? { resolve: cfg.resolve } : {}) });
  const interval = cfg.perHostIntervalMs ?? 1000;
  // Когда узел можно спросить снова. Очередь одного процесса: задача kb.links выполняет пробы по одной.
  const nextAt = new Map<string, number>();
  const clock = cfg.clock ?? { now: () => Date.now(), sleep };
  const wait = async (host: string) => {
    if (interval <= 0) return;
    const now = clock.now();
    const at = Math.max(now, nextAt.get(host) ?? 0);
    nextAt.set(host, at + interval);
    if (at > now) await clock.sleep(at - now);
  };
  return {
    async probe(url, opts) {
      // Учётная запись и не https отклоняет и сетевой слой; здесь до ожидания очереди узла.
      if (url.username || url.password) return BLOCKED;
      await wait(hostOf(url));
      const signal = AbortSignal.any([opts.signal, AbortSignal.timeout(cfg.timeoutMs)]);
      try {
        const response = await fetchGuarded(url, { method: 'HEAD', signal, headers: { 'user-agent': 'SmartupHub-LinkCheck/1' } });
        // Тело не нужно (у HEAD его нет, но сервер может прислать): соединение закрывается.
        await response.body?.cancel().catch(() => undefined);
        const state = stateOf(response.status);
        return { state, httpStatus: response.status, locationHost: state === 'redirect' ? locationHostOf(response.headers.get('location'), url) : null };
      } catch (error) {
        return error instanceof BlockedAddressError ? BLOCKED : UNREACHABLE;
      }
    },
  };
}
