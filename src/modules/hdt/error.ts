// Модуль hdt, слой error: ошибки модуля (docs/naming.md, раздел 5; правило ошибок: решение 0022).
// Сервис возвращает код, а не текст: текст на языке пользователя подставляет страница из messages/*.json.

export const HDT_ERROR_CODES = [
  'invalid_input',
  'not_found',
  'forbidden',
  // Настройку меняет только свежий вход администратора (аудит 23.11.2026, S10).
  'stale_session',
  'rate_limited',
  // Переход статуса запрещён таблицей раздела 7.2 или обращение уже изменилось (второе нажатие).
  'transition_refused',
  'contact_incomplete',
  // Закрытое обращение нельзя открыть заново: срок вышел (FR-TK-12).
  'reopen_expired',
  'already_rated',
  // Больше 10 файлов в одном сообщении (FR-TK-13).
  'too_many_files',
  'file_not_allowed',
  'file_too_large',
  // Приложенного файла больше нет или его нельзя приложить: удалён обходом через сутки, не прошёл проверку,
  // уже прикреплён или загружен другим человеком (без различия причин).
  'file_unavailable',
  // Рабочее место (веха M3): обращение уже взял другой сотрудник; смена приоритета без причины (FR-SLA-03);
  // "Решено" без итога или "исправлено в версии" без номера (FR-AG-09).
  'already_taken',
  'reason_required',
  'resolution_required',
  // Объединение дублей (решение 4 плана M3): само с собой, другая организация или цепочка к самому себе; объединённое
  // обращение нельзя открыть заново, клиент идёт в основное.
  'merge_refused',
  'merged',
  // Обращение изменили другие, пока у сотрудника была открыта страница: действие не выполнено (FR-AG-12).
  'changed',
  // На обращении уже предельное число тегов (проверка вехи M8, находка S2).
  'too_many_tags',
  // Выбранный канал ответа недоступен или не принадлежит обращению (веха C0, CH-11): ответ не сохранён.
  'channel_unavailable',
  // Чат с поддержкой не включён организации клиента (решение 0304): точки входа чата отклоняют клиента.
  'chat_disabled',
  // Срок первого ответа позже срока решения (аудит удобства 06.12.2026, С7; решение 0316): приоритеты в fields.
  'sla_order',
] as const;

export type HdtErrorCode = (typeof HDT_ERROR_CODES)[number];

export class HdtError extends Error {
  readonly code: HdtErrorCode;
  /** Через сколько секунд можно повторить (для rate_limited). */
  readonly retryAfterSec?: number;
  /** Кто уже взял обращение (для already_taken): идентификатор ставит ядро, имя подставляет слой api. */
  readonly holderId?: string;
  readonly holderName?: string;
  /** Что изменилось (для changed). */
  readonly changed?: { newMessages: number; statusChanged: boolean; assigneeChanged: boolean };
  /** Поля формы с ошибкой (для sla_order: приоритеты). */
  readonly fields?: readonly string[];

  constructor(
    code: HdtErrorCode,
    opts: {
      retryAfterSec?: number;
      holderId?: string;
      holderName?: string;
      changed?: { newMessages: number; statusChanged: boolean; assigneeChanged: boolean };
      fields?: readonly string[];
    } = {},
  ) {
    super(`hdt: ${code}`);
    this.name = 'HdtError';
    this.code = code;
    this.retryAfterSec = opts.retryAfterSec;
    this.holderId = opts.holderId;
    this.holderName = opts.holderName;
    this.changed = opts.changed;
    this.fields = opts.fields;
  }
}

export function isHdtError(error: unknown): error is HdtError {
  return error instanceof HdtError;
}
