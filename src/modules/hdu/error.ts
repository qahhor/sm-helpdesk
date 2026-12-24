// Модуль hdu, слой error: ошибки модуля (docs/naming.md, раздел 5).
// Сервис возвращает код, а не текст: текст на языке пользователя подставляет страница из messages/*.json.
// Правило ошибок всех модулей: docs/decisions/0022-error-convention.md.

export const HDU_ERROR_CODES = [
  'forbidden',
  'not_found',
  'invalid_input',
  'invalid_credentials',
  'rate_limited',
  'code_invalid',
  'code_locked',
  'link_invalid',
  'email_taken',
  'already_member',
  // Членство в организации отключено: приглашение его не включает, включает администратор в списке (план HDU1, А2).
  'member_disabled',
  // Учётная запись сотрудника: обезличивание клиента к ней не применяется (план HDU1, Б15).
  'staff_account',
  'not_member',
  'stale_session',
  // Шаг входа устарел: между паролем и кодом прошло больше 10 минут. Нужно начать вход заново.
  'sign_in_expired',
  // Проверка "не робот" не пройдена (решение 0018).
  'bot_check',
  // Адрес Smartup или сервера входа уже записан у другого сервера реестра.
  'server_taken',
  // После изменения в портале не осталось бы ни одного действующего администратора.
  'last_admin',
  // Домен почты уже записан у другой организации (FR-EM-06).
  'domain_taken',
  // Пароль сотрудника из частых: Password12345, проход по клавиатуре, повтор (аудит 23.11.2026, S11).
  'weak_password',
  // Запрос виджета без действующего токена виджета (план M6, решение 16): ответ 401, страница просит новый токен.
  'unauthenticated',
  // Номер телефона уже записан у другого пользователя; номер не похож на номер (веха C1, решение 0262).
  'phone_taken',
  'phone_invalid',
  // Установка биллинга Smartup уже привязана к другой организации; биллинг не подключён или не ответил (план INT1, решение 0433).
  'billing_taken',
  'billing_unavailable',
  // Сотрудник Verifix уже привязан к другому сотруднику портала (план INT1, решение 0436).
  'hrm_taken',
  // Второй фактор сотрудников на рабочем адресе выключить нельзя (решение 0656).
  'second_factor_enforced',
] as const;

export type HduErrorCode = (typeof HDU_ERROR_CODES)[number];

export class HduError extends Error {
  readonly code: HduErrorCode;
  /** Через сколько секунд можно повторить (для rate_limited). */
  readonly retryAfterSec?: number;

  constructor(code: HduErrorCode, opts: { retryAfterSec?: number } = {}) {
    super(`hdu: ${code}`);
    this.name = 'HduError';
    this.code = code;
    this.retryAfterSec = opts.retryAfterSec;
  }
}

export function isHduError(error: unknown): error is HduError {
  return error instanceof HduError;
}
