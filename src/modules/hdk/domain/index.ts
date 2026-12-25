import 'server-only';
import { BlockedAddressError, createGuardedFetch } from '@/security/outbound';
import { siteBaseUrl } from '../site-address';

// Проверка домена базы (план HDK3, Д3): портал один раз открывает сайт по новому адресу и смотрит, ответил ли он сам.
// Интерфейс, настоящая проверка и заглушка для тестов (CONTRIBUTING, раздел 5). Запрос идёт через защищённый слой
// исходящих запросов: на внутренние адреса сети он не пойдёт, даже если такой адрес записан в DNS.

/** dns: имя не найдено; certificate: имя есть, сертификата ещё нет; error: ответил не наш портал; active: работает. */
export type DomainState = 'dns' | 'certificate' | 'active' | 'error';
export interface DomainProbe {
  check(domain: string, code: string, portalUrl: string): Promise<DomainState>;
}

const TIMEOUT_MS = 8000;
/** Ответ Cloudflare, когда до сервера не дошло: 525 и 526 это сертификат источника. */
const CERTIFICATE_STATUS = new Set([525, 526]);
const DNS_ERRORS = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ENODATA', 'ESERVFAIL']);

const codeOf = (error: unknown): string => {
  for (let item: unknown = error, depth = 0; item && depth < 4; item = (item as { cause?: unknown }).cause, depth++) if (typeof (item as { code?: unknown }).code === 'string') return (item as { code: string }).code;
  return '';
};

export function createDomainProbe(doFetch: typeof fetch): DomainProbe {
  return {
    async check(domain, code, portalUrl) {
      try {
        const response = await doFetch(`${siteBaseUrl(portalUrl, domain)}/api/kb/site`, { redirect: 'manual', headers: { accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
        if (CERTIFICATE_STATUS.has(response.status)) return 'certificate';
        if (response.status !== 200 || Number(response.headers.get('content-length') ?? 0) > 1000) return 'error';
        const body = (await response.json()) as { site?: unknown } | null;
        return body?.site === code ? 'active' : 'error';
      } catch (error) {
        if (error instanceof BlockedAddressError) return 'error';
        const reason = codeOf(error);
        if (DNS_ERRORS.has(reason)) return 'dns';
        return /CERT|SSL|TLS|SELF_SIGNED|EPROTO|ECONNRESET/.test(reason) ? 'certificate' : 'error';
      }
    },
  };
}

let override: DomainProbe | null = null;
export function getDomainProbe(): DomainProbe {
  return override ?? createDomainProbe(createGuardedFetch({ allowLoopback: false }));
}
/** Подменяет проверку в тестах; null возвращает настоящую. */
export function setDomainProbeForTests(probe: DomainProbe | null): void {
  override = probe;
}
