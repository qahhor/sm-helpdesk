// Модуль hdr, слой error: ошибки модуля (docs/naming.md, раздел 5).
// Сервис возвращает код, а не текст: текст на языке пользователя подставляет страница (решение 0022).

// shortcut_taken: код шаблона ответа уже занят другим шаблоном (FR-AG-06).
// code_taken: код модуля продукта занят; changed: справочник изменился после предпросмотра загрузки (план HDR2).
// template_variable: в тексте шаблона неизвестная переменная; fields: язык текста, detail: сама переменная.
// tag_taken: название тега уже занято другим тегом; not_found: тега нет (FR-AUTO-13).
export const HDR_ERROR_CODES = ['forbidden', 'invalid_input', 'shortcut_taken', 'stale_session', 'tag_taken', 'not_found', 'code_taken', 'changed', 'template_variable'] as const;

export type HdrErrorCode = (typeof HDR_ERROR_CODES)[number];

export class HdrError extends Error {
  readonly code: HdrErrorCode;
  /** invalid_input: поля верхнего уровня ввода, которые не прошли схему (ошибка у поля формы; план HDR1, Б). */
  readonly fields: readonly string[];
  /** Что именно не принято: для текста ошибки у поля. */
  readonly detail: string | undefined;

  constructor(code: HdrErrorCode, fields: readonly string[] = [], detail?: string) {
    super(`hdr: ${code}`);
    this.name = 'HdrError';
    this.code = code;
    this.fields = fields;
    this.detail = detail;
  }
}

export function isHdrError(error: unknown): error is HdrError {
  return error instanceof HdrError;
}

/**
 * Нарушение уникального ограничения базы с этим именем (код 23505): два администратора одновременно заняли один код
 * или название. Проверка "занято" в коде идёт раньше и такие гонки не ловит (план HDR1, К1).
 */
export function isUniqueViolation(error: unknown, constraint: string): boolean {
  const e = error as { code?: unknown; constraint?: unknown; cause?: { code?: unknown; constraint?: unknown } } | null;
  const source = e?.code === '23505' ? e : e?.cause?.code === '23505' ? e.cause : null;
  return source !== null && source !== undefined && source.constraint === constraint;
}
