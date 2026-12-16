// Модуль hdh, слой error: ошибки каналов связи (правило ошибок: решение 0022). Сервис возвращает код, текст на языке
// пользователя подставляет страница из messages/*.json.

// test_channel_off: заглушка канала выключена (production или HUB_TEST_CHANNEL не задан).
// telegram_off: токен бота Telegram не задан; telegram_unavailable: Telegram не ответил (веха C1).
// group_unavailable: группа уже привязана, бот удалён из неё или организация не подходит (веха C2).
// Чат на сайте (веха C4): site_chat_off канал выключен; visitor_blocked адрес отмечен "Спам"; bot_check проверка
// "не робот" не пройдена; rate_limited предел частоты; turns_full реплик до передачи больше предела; session_closed
// обращение посетителя привязано к организации или закрыто.
export const HDH_ERROR_CODES = [
  'forbidden',
  'invalid_input',
  'not_found',
  'stale_session',
  'test_channel_off',
  'telegram_off',
  'telegram_unavailable',
  'group_unavailable',
  'site_chat_off',
  'visitor_blocked',
  'bot_check',
  'rate_limited',
  'turns_full',
  'session_closed',
  // Голосовое посетителя больше предела (VC1-4, решение 0444).
  'too_large',
  // Телефония (веха C6): already_bound звонок уже разобран; pbx_off АТС не подключена или выключена; no_extension у
  // сотрудника нет внутреннего номера; no_number у обращения нет номера клиента; call_unavailable АТС не поддерживает
  // звонок из портала; call_failed АТС отказала в звонке.
  'already_bound',
  'pbx_off',
  'no_extension',
  'no_number',
  'call_unavailable',
  'call_failed',
  // call_in_progress звонок ещё идёт; extension_taken внутренний номер уже у другого сотрудника (проверка C6).
  'call_in_progress',
  'extension_taken',
  // Записи и расшифровка (веха C7): reason_required включение без основания; recording_off запись выключена;
  // transcription_off расшифровка выключена; transcriber_off сервис расшифровки не подключён; no_recording у звонка
  // нет записи или файл не голосовой.
  'reason_required',
  'recording_off',
  'transcription_off',
  'transcriber_off',
  'no_recording',
  // Веха CA (решение 0312): warning_required запись включается без отметки о голосовом предупреждении в АТС;
  // telegram_privacy_off режим приватности бота в группах выключен; group_bot_admin у бота права администратора группы.
  'warning_required',
  'telegram_privacy_off',
  'group_bot_admin',
  // Несколько ботов (решение 0340): бот с этим именем уже подключён.
  'telegram_duplicate',
  // Виджеты сайтов (план EXT1-3): origin_taken адрес сайта уже у другого виджета.
  'origin_taken',
  // Удаление канала (HDH1, Б10): через канал уже что-то приходило, его можно только выключить.
  'channel_in_use',
] as const;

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
