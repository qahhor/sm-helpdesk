import type { LinkProbe, ProbeResult } from './types';

// Заглушка пробы ссылок (веха K5, задача 12; ответ владельца 0245): разработка, тесты и любой запуск без
// KB_LINK_CHECK=external. В сеть не ходит: отвечает заданным итогом по адресу, остальным ok с кодом 200, и запоминает
// адреса по порядку вызовов.

export type StubLinkProbe = LinkProbe & {
  /** Адреса проб по порядку. */
  calls: string[];
  /** Следующие пробы этого адреса отвечают этим итогом. */
  set(url: string, result: ProbeResult): void;
};

const OK: ProbeResult = { state: 'ok', httpStatus: 200, locationHost: null };

export function createStubLinkProbe(results?: ReadonlyMap<string, ProbeResult>): StubLinkProbe {
  const answers = new Map(results ?? []);
  const calls: string[] = [];
  return {
    calls,
    set(url, result) {
      answers.set(url, result);
    },
    async probe(url) {
      calls.push(url.href);
      return answers.get(url.href) ?? OK;
    },
  };
}
