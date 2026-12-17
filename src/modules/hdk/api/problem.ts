import 'server-only';
import { problemResponse } from '@/modules/hdc/api';
import { HdkError, type HdkErrorCode } from '../error';

// Модуль hdk, слой api: ответ HTTP на ошибку модуля (план HDK2, К16). Одна таблица для всех обработчиков hdk: прежде
// forbidden давал 400, 403 или 500 в зависимости от обработчика, rate_limited в оценке давал 400.

export const HDK_HTTP_STATUS = {
  forbidden: 403,
  invalid_input: 400,
  idea_not_in_development: 409,
  release_hidden_link: 409,
  not_found: 404,
  conflict: 409,
  stale_session: 401,
  rate_limited: 429,
  file_not_allowed: 415,
  file_too_large: 413,
  not_ready: 409,
  release_audience_conflict: 409,
  not_resolved: 409,
} as const satisfies Record<HdkErrorCode, number>;

/** Срок повтора, если отказ по частоте его не назвал. */
const RETRY_AFTER_DEFAULT_SEC = 60;

/** problem+json по коду модуля; ошибка не модуля уходит дальше (обработчик отвечает 500). */
export function hdkProblemResponse(error: unknown, headers: Record<string, string> = {}): Response {
  if (!(error instanceof HdkError)) throw error;
  const extra: Record<string, string> = error.code === 'rate_limited' ? { 'Retry-After': String(error.retryAfterSec ?? RETRY_AFTER_DEFAULT_SEC) } : {};
  return problemResponse(HDK_HTTP_STATUS[error.code], error.code, { ...headers, ...extra });
}
