import type { LinkState } from '../pref';

// Проба внешней ссылки (веха K5, задача 12; UX-W-19, K-T6, ответ владельца 0245): интерфейс, общий для настоящей
// проверки через src/security/outbound.ts и заглушки (CLAUDE.md: внешний сервис это интерфейс, настоящая реализация
// и заглушка). Итог skipped даёт только проба без сети (KB_LINK_CHECK не external, решение 0244): адрес домена вне
// kb.allowed_domains до пробы не доходит вовсе.

export type ProbeState = LinkState;

/** Итог одной пробы: состояние, код ответа и узел назначения переадресации (по нему никто не идёт). */
export type ProbeResult = { state: ProbeState; httpStatus: number | null; locationHost: string | null };

export interface LinkProbe {
  /** Не бросает: любой сбой это итог unreachable или blocked. */
  probe(url: URL, opts: { signal: AbortSignal }): Promise<ProbeResult>;
}
