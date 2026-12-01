import type { CdnPurger, PurgeResult } from './types';

// Заглушка сброса кеша (веха K3, задача Г1; решение владельца 0229, п. 4): разработка, тесты и любой запуск без
// CLOUDFLARE_ZONE_ID и CLOUDFLARE_PURGE_TOKEN. Запоминает пачки адресов; тест может велеть ей отвечать сбоем.

export type StubPurger = CdnPurger & {
  /** Пачки адресов по порядку вызовов, и неудачных тоже. */
  calls: string[][];
  /** Следующие вызовы отвечают этим сбоем; null возвращает успех. */
  failWith(failure: { retryable: boolean; reason: string } | null): void;
};

export function createStubPurger(): StubPurger {
  let failure: { retryable: boolean; reason: string } | null = null;
  const calls: string[][] = [];
  return {
    calls,
    failWith(next) {
      failure = next;
    },
    async purge(urls): Promise<PurgeResult> {
      const unique = [...new Set(urls)];
      if (unique.length === 0) return { ok: true, purged: 0 };
      calls.push(unique);
      return failure ? { ok: false, ...failure } : { ok: true, purged: unique.length };
    },
  };
}
