// Модуль hdh, слой error: ошибки каналов связи (правило ошибок: решение 0022). Сервис возвращает код, текст на языке
// пользователя подставляет страница из messages/*.json.

// test_channel_off: заглушка канала выключена (production или HUB_TEST_CHANNEL не задан).
export const HDH_ERROR_CODES = ['forbidden', 'invalid_input', 'not_found', 'stale_session', 'test_channel_off'] as const;

export type HdhErrorCode = (typeof HDH_ERROR_CODES)[number];

export class HdhError extends Error {
  readonly code: HdhErrorCode;

  constructor(code: HdhErrorCode) {
    super(`hdh: ${code}`);
    this.name = 'HdhError';
    this.code = code;
  }
}

export function isHdhError(error: unknown): error is HdhError {
  return error instanceof HdhError;
}
