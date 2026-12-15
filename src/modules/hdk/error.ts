// Модуль hdk, слой error: ошибки модуля (docs/naming.md, раздел 5; правило ошибок: решение 0022).
// Сервис возвращает код, а не текст: текст на языке пользователя подставляет страница из messages/*.json.

// conflict: черновик изменён в другой вкладке или другим сотрудником (автосохранение с проверкой версии строки, UX-W-04).
// not_ready: публикация не прошла панель готовности (UX-W-07), подробности в ответе функции, а не в коде.
export const HDK_ERROR_CODES = [
  'forbidden',
  'invalid_input',
  'idea_not_in_development',
  'release_hidden_link',
  'not_found',
  'conflict',
  'stale_session',
  'rate_limited',
  'file_not_allowed',
  'file_too_large',
  'not_ready',
  'release_audience_conflict',
  // Решение из обращения: обращение ещё не решено и не закрыто (FR-SOL-02).
  'not_resolved',
] as const;
export type HdkErrorCode = (typeof HDK_ERROR_CODES)[number];

export class HdkError extends Error {
  readonly code: HdkErrorCode;
  readonly retryAfterSec: number | undefined;
  /** Причина invalid_input, которую страница показывает своим текстом (решение рецензента, HDK1 У9). Без текста пользователя. */
  readonly reason: string | undefined;

  constructor(code: HdkErrorCode, opts: { retryAfterSec?: number; reason?: string } = {}) {
    super(`hdk: ${code}`);
    this.name = 'HdkError';
    this.code = code;
    this.retryAfterSec = opts.retryAfterSec;
    this.reason = opts.reason;
  }
}

export function isHdkError(error: unknown): error is HdkError {
  return error instanceof HdkError;
}

/**
 * Код ошибки для журнала без её текста (HDK1 К3, решение 0513): SQLSTATE или код модуля, код причины, иначе
 * 'unexpected'. Текст ошибки может нести данные статьи или клиента, в событие он не идёт.
 */
export function errorCodeOf(error: unknown): string {
  const code = error && typeof error === 'object' && 'code' in error ? (error as { code: unknown }).code : undefined;
  const cause = error && typeof error === 'object' && 'cause' in error ? (error as { cause: unknown }).cause : undefined;
  const inner = cause && typeof cause === 'object' && 'code' in cause ? (cause as { code: unknown }).code : undefined;
  return typeof code === 'string' ? code : typeof inner === 'string' ? inner : 'unexpected';
}
