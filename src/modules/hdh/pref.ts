// Модуль hdh: каналы связи (этап 3, ТЗ 19; веха C0, план docs/archive/plans/C0.md, решение 0261). Константы и перечни без
// обращений к базе: их берут другие модули и страницы.

/** Виды аккаунтов каналов (hdh_accounts_c1). test: заглушка канала для тестов и локального демо, не в production. */
export const ACCOUNT_KINDS = ['telegram_bot', 'whatsapp_number', 'webchat_site', 'pbx', 'test'] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];

/** Виды аккаунтов, которые принимают и отправляют сообщения через общий путь вехи C0. АТС идёт отдельным интерфейсом (C6). */
export const MESSAGING_KINDS = ['telegram_bot', 'whatsapp_number', 'webchat_site', 'test'] as const satisfies readonly AccountKind[];
export type MessagingKind = (typeof MESSAGING_KINDS)[number];

/**
 * Секреты аккаунта (hdh_account_secrets_c1, миграция 0320; план EXT1-2, решение 2). token: токен бота Telegram или
 * доступа WhatsApp; webhook_secret: секрет вебхука Telegram; app_secret и verify_token: WhatsApp; api_key: АТС.
 */
export const ACCOUNT_SECRET_NAMES = ['token', 'webhook_secret', 'app_secret', 'verify_token', 'api_key'] as const;
export type AccountSecretName = (typeof ACCOUNT_SECRET_NAMES)[number];

/** Назначение аккаунта канала (план EXT1-3, решение 0341): выбирает приветствие и подпись для сотрудника. */
export const ACCOUNT_PURPOSES = ['support', 'sales', 'partners'] as const;
export type AccountPurpose = (typeof ACCOUNT_PURPOSES)[number];
/** Адресов сайтов у одного виджета не больше. */
export const WIDGET_ORIGINS_MAX = 20;

export const ACCOUNT_STATUSES = ['active', 'disabled'] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export const THREAD_KINDS = ['private', 'group'] as const;
export type ThreadKind = (typeof THREAD_KINDS)[number];

export const THREAD_STATUSES = ['active', 'blocked', 'closed'] as const;
export type ThreadStatus = (typeof THREAD_STATUSES)[number];

/** Итоги разбора входящего события (hdh_inbound_c3, план C0, решение 6). */
export const INBOUND_RESULTS = [
  'message',
  'command',
  'button',
  'delivery',
  'duplicate',
  'stale',
  'ignored',
  'rate_limited',
  'awaiting_choice',
  'disabled',
  'failed',
  'deflected',
] as const;
export type InboundResult = (typeof INBOUND_RESULTS)[number];

/** Канал в очереди исходящих (hdn_outbox.channel) и источник сообщения обращения по виду аккаунта (CH-53). */
export const CHANNEL_OF_KIND = {
  telegram_bot: 'telegram',
  whatsapp_number: 'whatsapp',
  webchat_site: 'webchat',
  test: 'test',
} as const satisfies Record<MessagingKind, string>;
export type OutboxChannel = (typeof CHANNEL_OF_KIND)[MessagingKind];

/** Источник сообщения обращения (hdt TICKET_SOURCES) по виду аккаунта. Чат на сайте и в виджете это chat (19.13). */
export const SOURCE_OF_KIND = {
  telegram_bot: 'telegram',
  whatsapp_number: 'whatsapp',
  webchat_site: 'chat',
  test: 'test',
} as const satisfies Record<MessagingKind, string>;

/** Вид привязки человека (hdu_contact_identities.kind) по виду аккаунта. */
export const IDENTITY_OF_KIND = {
  telegram_bot: 'telegram',
  whatsapp_number: 'whatsapp',
  webchat_site: 'webchat',
  test: 'test',
} as const satisfies Record<MessagingKind, string>;

/** Предел тела вебхука, байт (19.15: readJsonLimited(req, 256_000); hdh_inbound_c2). */
export const WEBHOOK_BODY_MAX = 256_000;
/** Событие старше суток по времени канала не разбирается (C-T2). */
export const STALE_EVENT_MS = 24 * 60 * 60_000;
/** Сырые события хранятся столько суток (19.13, C-T7). */
export const INBOUND_KEEP_DAYS = 30;
/** Одно открытое обращение с активностью не старше суток получает сообщение без вопроса (19.6, правило 3). */
export const ACTIVE_WITHIN_MS = 24 * 60 * 60_000;
/** Сколько открытых обращений показывать кнопками в вопросе "к какому обращению" (19.6, правило 5). */
export const ASK_TICKETS_MAX = 5;
/** Предел текста сообщения в базе (hdt_ticket_messages_c2), знаков. */
export const MESSAGE_BODY_MAX = 20_000;
/** Тема нового обращения из канала: первые знаки первого сообщения. */
export const TITLE_MAX = 80;
/** Попыток разбора одного события до итога failed. */
export const INBOUND_MAX_ATTEMPTS = 5;
/**
 * Состояние доставки пришло раньше, чем портал записал ссылку на своё сообщение (ТЗ 19.20 "нарушенный порядок"; веха
 * CA, решение 0312): строка остаётся неразобранной и разбирается снова, всего не больше трёх попыток, не раньше чем
 * через 30 секунд после приёма. После третьей попытки без ссылки строка закрывается итогом delivery.
 */
export const DELIVERY_REF_ATTEMPTS = 3;
export const DELIVERY_REF_RETRY_MS = 30_000;

/** Данные кнопки выбора обращения: "t:<номер>" или "t:new" (19.6, правила 3а и 5). */
export const CHOICE_PREFIX = 't:';
/** Кнопки под ответом AI-помощника: "a:h|n|s:<сообщение>" (веха C1, CH-23). */
export const AI_PREFIX = 'a:';
/** Кнопки подсказки решения: "d:h|n:<номер решения>:<строка ожидания>" (веха C1, решение 7). */
export const DEFLECT_PREFIX = 'd:';
/** Кнопки влияния: "i:<влияние>:<строка ожидания>" (веха C1, решение 7). */
export const IMPACT_PREFIX = 'i:';
/** Кнопки пересылки сотрудника: "f:<номер варианта|g>:<строка пересланного сообщения>" (веха C1, решение 12). */
export const FORWARD_PREFIX = 'f:';
/** Сколько ждать выбора клиента для пересланного сообщения (веха C1, решение 12). */
export const FORWARD_WAIT_MS = 30 * 60_000;
/** Виды аккаунтов, где новое обращение начинается с подсказки решения и вопроса о влиянии (веха C1, решение 7). */
export const GUIDED_KINDS = ['telegram_bot'] as const satisfies readonly MessagingKind[];
/**
 * Команды без модели (19.10; CH-22): мои обращения, статус по номеру, новое обращение, справка, первое открытие
 * бота. Привязка, вход, язык и отвязка Telegram разбираются отдельно (hdh/core/telegram-identity.ts).
 */
export const COMMANDS = ['my', 'status', 'new', 'help', 'start'] as const;
/** Сколько ждать первого сообщения после /new или кнопки "Новое обращение" (веха C1, решение 6). */
export const NEW_PROMPT_MS = 30 * 60_000;
export type ChannelCommand = (typeof COMMANDS)[number];

/**
 * "Продолжить в Telegram или WhatsApp" (CR-12, решение 0526): кнопка в портале ведёт в бот с номером обращения.
 * Telegram: /start t<номер> (аккаунт привязан) или /start <код привязки>t<номер> (привязка и обращение одним
 * переходом). WhatsApp: "SMARTUP #<номер>" или "SMARTUP <код> #<номер>". Номер не секрет: обращение связывается с
 * диалогом, только если пишет привязанный аккаунт автора открытого обращения.
 */
export const CONTINUE_FOCUS_MS = 24 * 60 * 60_000;
const LINK_CODE_LENGTH = 43;
const TICKET_TAIL = /^t([1-9][0-9]{0,8})$/;
const LINK_CODE = /^[A-Za-z0-9_-]{43}$/;

export type ContinueArg = { code: string | null; number: number };

/** Параметр /start: номер обращения и, если есть, код привязки перед ним. Обычный код привязки: null. */
export function continueStartArg(arg: string | null | undefined): ContinueArg | null {
  if (!arg) return null;
  const only = TICKET_TAIL.exec(arg);
  if (only) return { code: null, number: Number(only[1]) };
  const code = arg.slice(0, LINK_CODE_LENGTH);
  const tail = TICKET_TAIL.exec(arg.slice(LINK_CODE_LENGTH));
  return tail && LINK_CODE.test(code) ? { code, number: Number(tail[1]) } : null;
}

/** Текст WhatsApp "SMARTUP #<номер>" (аккаунт привязан): номер обращения. Иначе null. */
export function continueWhatsAppText(text: string): number | null {
  const found = /^SMARTUP\s+#([1-9][0-9]{0,8})$/i.exec(text.trim());
  return found ? Number(found[1]) : null;
}

/** Состояния доставки сообщения в канал, которые видит сотрудник (CH-17). */
export const DELIVERY_STATES = ['queued', 'sent', 'delivered', 'read', 'failed'] as const;
export type DeliveryState = (typeof DELIVERY_STATES)[number];
/** Порядок состояний: отметка канала не двигает состояние назад (план C0, решение 13). */
export const DELIVERY_RANK: Readonly<Record<'queued' | 'sent' | 'delivered' | 'read', number>> = { queued: 0, sent: 1, delivered: 2, read: 3 };

/** Почему канал недоступен для ответа (план C0, решение 15). */
/** ticket_private: личное обращение в группу проекта не пишется (веха C2, C-T6). */
/** spend_limit: предел расходов WhatsApp за месяц достигнут (веха C5, CH-34). */
export const UNAVAILABLE_REASONS = ['account_disabled', 'thread_blocked', 'thread_closed', 'window_closed', 'ticket_private', 'spend_limit'] as const;
export type UnavailableReason = (typeof UNAVAILABLE_REASONS)[number];

// --- Чат на сайте для посетителя без входа (веха C4; ТЗ 19.9 "Сайт", 19.13, CH-37, CH-54; план C4, решения 2-5). ---

/** Сессия посетителя живёт 24 часа от последнего сообщения (решение 2 плана C4). */
export const VISITOR_SESSION_HOURS = 24;
/** Реплик до передачи не больше 30: дальше чат-бот предлагает сотрудника. */
export const VISITOR_TURNS_MAX = 30;
/** Длина вопроса посетителя, как у ответа справки (K4). */
export const VISITOR_TEXT_MAX = 2000;
/** "Спам" закрывает новые сессии с того же адреса на 30 дней (решение 8 плана C4). */
export const VISITOR_SPAM_DAYS = 30;
/** Строки сессий удаляются через 30 дней после срока (решение 11 плана C4). */
export const VISITOR_KEEP_DAYS = 30;
/** Найденных статей кнопками-вариантами, когда готового ответа нет (решение 4 плана C4). */
export const VISITOR_PICKS_MAX = 3;

/** Статья в реплике чат-бота: то, что нужно ссылке и кнопке. */
export type VisitorArticle = { number: number; slug: string; title: string; locale: 'ru' | 'uz' | 'en' };

/**
 * Реплика разговора до передачи. visitor: вопрос посетителя; bot: ответ справки (pending с токеном опроса ответа K4,
 * no_answer со статьями-вариантами, limited при исчерпанном пределе); rating: "Помогло" или "Не помогло" на ответ.
 */
export type VisitorTurn =
  // key: ключ сообщения с устройства посетителя (C7, поток Д): повтор вопроса с тем же ключом не пишет второй реплики.
  | { kind: 'visitor'; at: string; text: string; key?: string }
  | { kind: 'bot'; at: string; status: 'pending' | 'no_answer' | 'limited'; answerId?: string; pollToken?: string; articles: VisitorArticle[] }
  | { kind: 'rating'; at: string; answerId: string; helped: boolean };

// --- WhatsApp (веха C5; ТЗ 19.8; план C5, решения 3-5; решение 0270). ---

/** Служебный шаблон "есть ответ" в кабинете Meta (ответ владельца 0270, п. 1): одна переменная, номер обращения. */
export const WA_ANSWER_TEMPLATE = 'smartup_ticket_answer';
/** После нового сообщения клиента уходят не больше трёх последних ждущих ответов (решение 4 плана C5). */
export const WA_RELEASE_MAX = 3;
/** Ждущий ответ старше 30 дней не отправляется: он есть в портале и в письме. */
export const WA_WAIT_MAX_DAYS = 30;
/** Цены категорий WhatsApp в долларах за сообщение (настройка администратора, сверяется с тарифами Meta). */
export const WA_PRICES_SETTING = 'whatsapp.prices';
/** Предел расходов WhatsApp на месяц в долларах (CH-34): без него учёт идёт, остановки нет. */
export const WA_LIMIT_SETTING = 'whatsapp.monthly_limit_usd';
/** Пороги предупреждения администратора: 80% и 100% предела (решение 6 плана C5). */
export const WA_ALERT_PERCENTS = [80, 100] as const;

// --- Телефония (веха C6; ТЗ 19.11; план C6; решение 0271) ---

export const CALL_DIRECTIONS = ['in', 'out'] as const;
export type CallDirection = (typeof CALL_DIRECTIONS)[number];
/** ringing: звонит; answered: разговор; missed: пропущен; ended: завершён после разговора (hdh_calls_c5). */
export const CALL_STATUSES = ['ringing', 'answered', 'missed', 'ended'] as const;
export type CallStatus = (typeof CALL_STATUSES)[number];
/** Итог разбора сотрудником (hdh_calls_c6). */
export const CALL_OUTCOMES = ['ticket', 'not_client'] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];
/** Пропущенным считается звонок, который звонил не меньше стольких секунд (ответ владельца 0271, п. 1). */
export const MISSED_MIN_RING_S = 5;
/** Повторные пропущенные с того же номера за столько минут идут в одно обращение (ответ владельца 0271, п. 1). */
export const MISSED_MERGE_MIN = 60;
/** Открытое обращение клиента с активностью за столько часов получает пропущенный звонок событием (CH-48). */
export const MISSED_ACTIVE_HOURS = 24;
/** Раздел "Звонки": за сколько дней список (план C6, решение 9). */
export const CALLS_LIST_DAYS = 30;
/** Итог звонка, знаков (hdh_calls_c8). */
export const CALL_SUMMARY_MAX = 2000;
/** Звонок из обращения ждёт первого события АТС столько секунд, потом событие исходящего звонка с тем же внутренним
 * номером и номером клиента присоединяется к нему (план C6, решение 8). */
export const ORIGINATE_MATCH_S = 120;

// --- Записи и расшифровка (веха C7; ТЗ 19.11, CH-45, CH-49, CH-50, CH-30; план C7, решения 1-9; решения 0272, 0273) ---

/** Запись разговоров включена (ссылка АТС хранится и выдаётся). По умолчанию выключена, включает admin с основанием. */
export const RECORDING_SETTING = 'telephony.recording';
/** Машинная расшифровка включена. По умолчанию выключена; звонок расшифровывается, только если включена и запись. */
export const TRANSCRIPTION_SETTING = 'telephony.transcription';
/**
 * Голосовые из каналов расшифровываются сами, без нажатия (VC1-3, решение 0443). По умолчанию выключена; действует,
 * только пока включена и сама расшифровка.
 */
export const VOICE_AUTO_SETTING = 'telephony.voice_auto';
/** Сами расшифровываются только голосовые из этих каналов (чат сайта: после передачи сотруднику). */
export const VOICE_AUTO_SOURCES: readonly string[] = ['telegram', 'whatsapp', 'chat'];
/** Голосовое больше этого размера само не расшифровывается, только по нажатию: 20 МБ. */
export const VOICE_AUTO_MAX_BYTES = 20_000_000;
/**
 * Голосовое посетителя в чате сайта (VC1-4, решение 0444): тип записи браузера, расширение файла и настоящий тип по
 * содержимому. Chrome и Firefox пишут Opus в WebM или Ogg, Safari AAC в MP4.
 */
export const VISITOR_VOICE_TYPES: Readonly<Record<string, { ext: string; sniff: 'webm' | 'ogg' | 'mp4' }>> = {
  'audio/webm': { ext: 'webm', sniff: 'webm' },
  'audio/ogg': { ext: 'ogg', sniff: 'ogg' },
  'audio/mp4': { ext: 'm4a', sniff: 'mp4' },
};
/** Предел голосового посетителя: 1,5 МБ (2 минуты при 32-64 кбит/с), меньше предела тела запроса Caddy 2 МБ. */
export const VISITOR_VOICE_MAX_BYTES = 1_500_000;
/** Срок хранения ссылок на записи и расшифровок в сутках (ответ владельца 0272, п. 5). */
export const KEEP_DAYS_SETTING = 'telephony.keep_days';
/** Узлы, на которые разрешено перенаправлять за записью, кроме домена АТС (C7-I9: нет открытого перенаправления). */
export const RECORDING_HOSTS_SETTING = 'telephony.recording_hosts';
export const KEEP_DAYS_DEFAULT = 365;
export const KEEP_DAYS_MIN = 30;
export const KEEP_DAYS_MAX = 3650;
/** Основание включения (номер и дата заключения юриста), знаков. */
export const RECORDING_REASON_MIN = 5;
export const RECORDING_REASON_MAX = 300;
/** Узлов записи в настройке не больше. */
export const RECORDING_HOSTS_MAX = 10;
/** Ссылка на запись из события АТС не длиннее, знаков. */
export const RECORDING_URL_MAX = 2000;

/** Состояния расшифровки (hdh_call_transcripts_c4). */
export const TRANSCRIPT_STATES = ['pending', 'done', 'failed'] as const;
export type TranscriptState = (typeof TRANSCRIPT_STATES)[number];
/**
 * Причина неудачи (hdh_call_transcripts_c12): сервис не подключён, настройка выключена, запись или файл недоступны,
 * сбой сервиса после всех повторов, звук больше предела сервиса.
 */
export const TRANSCRIPT_FAILURES = ['not_connected', 'disabled', 'unavailable', 'failed', 'too_large'] as const;
export type TranscriptFailure = (typeof TRANSCRIPT_FAILURES)[number];
/** Отметка качества расшифровки сотрудником (hdh_call_transcripts_c13; VC1-2, решение 0442): верно или есть ошибки. */
export const TRANSCRIPT_QUALITIES = ['good', 'poor'] as const;
export type TranscriptQuality = (typeof TRANSCRIPT_QUALITIES)[number];
/** Текст и итог расшифровки, знаков (hdh_call_transcripts_c5, c6). */
export const TRANSCRIPT_TEXT_MAX = 100_000;
export const TRANSCRIPT_SUMMARY_MAX = 4000;
/** Категория учёта секунд расшифрованного звука в hdh_channel_usage (план C7, решение 7): без оценки стоимости. */
export const TRANSCRIPTION_USAGE_CATEGORY = 'transcription';

/**
 * Провайдеры АТС (план EXT1-2, решение 4; решение 0340): код в настройках аккаунта АТС (config.provider). Новый
 * провайдер добавляется одним файлом реализации и строкой здесь и в реестре pbx-providers.ts.
 */
export const PBX_PROVIDERS = ['onlinepbx'] as const;
export type PbxProviderCode = (typeof PBX_PROVIDERS)[number];
