// Модуль hdk, слой error: ошибки модуля (docs/naming.md, раздел 5; правило ошибок: решение 0022).
// Сервис возвращает код, а не текст: текст на языке пользователя подставляет страница из messages/*.json.

import type { z } from 'zod';
import { pgCodeOf } from '@/db/pg-error';

export { pgCodeOf } from '@/db/pg-error';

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

/** Причины invalid_input решения рецензента, у каждой свой текст на странице (HDK1 У9; план HDK2, К28). */
export const HDK_ERROR_REASONS = ['open_comments', 'no_open_comments', 'next_reviewer', 'customer_data'] as const;
export type HdkErrorReason = (typeof HDK_ERROR_REASONS)[number];

export class HdkError extends Error {
  readonly code: HdkErrorCode;
  readonly retryAfterSec: number | undefined;
  /** Причина invalid_input, которую страница показывает своим текстом (решение рецензента, HDK1 У9). Без текста пользователя. */
  readonly reason: HdkErrorReason | undefined;

  constructor(code: HdkErrorCode, opts: { retryAfterSec?: number; reason?: HdkErrorReason } = {}) {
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

/** Проверка ввода схемой Zod: неверный ввод это invalid_input без текста ошибки (К12, план HDK2, К15). */
export function parseOrThrow<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new HdkError('invalid_input');
  return parsed.data;
}

/**
 * Ошибка базы в код модуля, одна таблица на модуль (план HDK2, К15): отказ политики или триггера прав (42501) это
 * forbidden; повтор ключа (23505) и занятая блокировка (55P03) это conflict; ограничение, ключ, неверное значение и
 * слишком длинная строка (23514, 23503, 22P02, 22001) это invalid_input. overrides меняет ответ на код там, где у точки
 * входа свой смысл (например, 23514 триггера состояния это conflict). Ошибка модуля и прочие ошибки уходят как есть.
 */
export const DB_ERROR_CODES: Readonly<Record<string, HdkErrorCode>> = {
  '42501': 'forbidden',
  '23505': 'conflict',
  '55P03': 'conflict',
  '23514': 'invalid_input',
  '23503': 'invalid_input',
  '22P02': 'invalid_input',
  '22001': 'invalid_input',
};

export function dbErrorCode(error: unknown, overrides: Readonly<Record<string, HdkErrorCode>> = {}): HdkErrorCode | undefined {
  const pg = pgCodeOf(error);
  return pg === undefined ? undefined : (overrides[pg] ?? DB_ERROR_CODES[pg]);
}

export function mapDbError(error: unknown, overrides: Readonly<Record<string, HdkErrorCode>> = {}): never {
  if (error instanceof HdkError) throw error;
  const code = dbErrorCode(error, overrides);
  if (code) throw new HdkError(code);
  throw error;
}
