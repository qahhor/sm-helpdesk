// Сброс кеша CDN (веха K3, задача Г1; ТЗ 18.10, K-T4; решение 11 плана K3): интерфейс, общий для Cloudflare и
// заглушки. Адреса только полные (схема, узел, путь): Cloudflare сбрасывает по полному адресу.

/** Итог сброса пачки адресов. retryable: временный сбой (предел частоты, сбой сервера, сеть), очередь повторит. */
export type PurgeResult = { ok: true; purged: number } | { ok: false; retryable: boolean; reason: string };

export interface CdnPurger {
  /** Сбрасывает адреса целиком. Не бросает: любой сбой это ok: false. Пустой список: ok без запроса. */
  purge(urls: readonly string[]): Promise<PurgeResult>;
}
