// Модуль hdt (обращения), слой pref: константы и коды (docs/naming.md, раздел 5). Значения из ТЗ, раздел 7.2.

import { PERMISSIONS } from '@/modules/hdc/pref';
import type { DetectedType } from '@/modules/hdc/api';

/** Тип обращения (FR-TK-01). */
export const TICKET_TYPES = ['bug', 'question', 'service_request'] as const;
export type TicketType = (typeof TICKET_TYPES)[number];

/** Влияние на работу (FR-TK-03): "Работа остановлена", "Серьёзно мешает", "Неудобство", "Вопрос". */
export const IMPACTS = ['blocker', 'major', 'minor', 'question'] as const;
export type Impact = (typeof IMPACTS)[number];

export const PRIORITIES = ['p1', 'p2', 'p3', 'p4'] as const;
export type Priority = (typeof PRIORITIES)[number];

/** Предварительный приоритет из влияния (FR-TK-03). */
export const PRIORITY_BY_IMPACT: Record<Impact, Priority> = { blocker: 'p1', major: 'p2', minor: 'p3', question: 'p4' };

/** Статусы обращения (раздел 7.2). */
export const TICKET_STATUSES = ['new', 'in_progress', 'waiting_customer', 'in_development', 'resolved', 'closed'] as const;

/** Режим обращения (веха C3, ТЗ 19.13, CH-36): обычный или живой диалог в чате. Меняет только код. */
export const TICKET_MODES = ['async', 'live'] as const;
export type TicketMode = (typeof TICKET_MODES)[number];
/** Статусы, при которых чат продолжает обращение (план C3, решение 2): решённое и закрытое не продолжаются. */
export const CHAT_OPEN_STATUSES = ['new', 'in_progress', 'waiting_customer', 'in_development'] as const;
/** Открытые статусы: всё, кроме решённого и закрытого (HDT1, К2; решение 0554). Один источник вместо копий по модулю. */
export const OPEN_STATUSES: readonly TicketStatus[] = CHAT_OPEN_STATUSES;
/** Решённое и закрытое: итог есть, сроки на паузе, правила и передачи не действуют (HDT1, К2; решение 0554). */
export const SETTLED_STATUSES: readonly TicketStatus[] = ['resolved', 'closed'];
/** Срок не идёт или ход клиента: "Ждём клиента", решённое и закрытое показываются спокойными (HDT2, К19). */
export const CALM_STATUSES: readonly TicketStatus[] = ['waiting_customer', ...SETTLED_STATUSES];

/** Доступность сотрудника для онлайн-чата (веха C3, CH-38; план C3, решение 4). */
export const AVAILABILITY_STATUSES = ['online', 'away', 'offline'] as const;
export type AvailabilityStatus = (typeof AVAILABILITY_STATUSES)[number];
/** Роли, которые выходят на линию чата (решение 4): линии и администратор. */
export const LIVE_CHAT_ROLES = PERMISSIONS['chat.live'].roles;
/** Роли линии для живого чата (решение 5): чат линии получает её роль или администратор, вышедший на линию. */
export const LIVE_LINE_ROLES: Record<'l1' | 'l2' | 'care' | 'sales', readonly string[]> = { l1: ['agent_l1'], l2: ['agent_l2'], care: ['care'], sales: ['sales'] };
/** Предел одновременных живых чатов по умолчанию и его границы (решение 4, макет 19.14 "2 из 4"). */
export const MAX_LIVE_CHATS_DEFAULT = 4;
export const MAX_LIVE_CHATS_LIMIT = 20;
/** Сколько минут без открытого рабочего места сотрудник остаётся на линии (решение 4). */
export const LIVE_SEEN_TIMEOUT_MIN = 10;
/** Сколько минут молчания переводят живой чат в обычный режим (CH-40, решение 8). */
export const CHAT_SILENCE_MIN = 10;
/** Срок первого ответа сотрудника в живом чате, рабочих минут (ТЗ 19.18, решение 85; план C3, решение 7). */
export const LIVE_SLA_SETTING = 'sla.live_first_response_minutes';
export const LIVE_SLA_DEFAULT_MIN = 3;
/** Срок первого ответа линии продаж, рабочих минут (EXT1-5, ответ владельца 2): настройка, по умолчанию 15. */
export const SALES_SLA_SETTING = 'sla.sales_first_response_minutes';
export const SALES_SLA_DEFAULT_MIN = 15;
/** Срок привязки или закрытия обращения в "Неопознанных", рабочих часов (веха C4, ТЗ 19.18, решение 85; ответ 0269). */
export const UNIDENTIFIED_BIND_SETTING = 'sla.unidentified_bind_hours';
export const UNIDENTIFIED_BIND_DEFAULT_HOURS = 4;
/** Срок перезвона по пропущенному звонку, рабочих минут (веха C6, ТЗ 19.18, решение 85; CH-48). */
export const CALLBACK_SLA_SETTING = 'sla.callback_minutes';
export const CALLBACK_SLA_DEFAULT_MIN = 30;
/** Создание чата: один раз в 5 секунд на пользователя, второй запрос дописывает в созданный (проверка C3, находка 4). */
export const CHAT_CREATE_RULE = { limit: 1, windowSec: 5 } as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

/** Разрешённые переходы статуса (раздел 7.2). Любой другой переход сервис отклоняет. */
const TRANSITIONS: Readonly<Record<TicketStatus, readonly TicketStatus[]>> = {
  new: ['in_progress', 'waiting_customer'],
  in_progress: ['waiting_customer', 'in_development', 'resolved'],
  waiting_customer: ['in_progress', 'resolved', 'closed'],
  in_development: ['in_progress', 'resolved'],
  resolved: ['closed', 'in_progress'],
  closed: ['in_progress'],
};

export const canTransition = (from: TicketStatus, to: TicketStatus): boolean => TRANSITIONS[from].includes(to);

/** Видимость (FR-TK-04): вся организация или только автор (и администратор клиента). */
export const VISIBILITIES = ['org', 'private'] as const;
export type Visibility = (typeof VISIBILITIES)[number];

/** Линии обращений; sales: линия продаж (EXT1-5, решение 0348), её ведут роль sales, care и admin. */
export const QUEUES = ['l1', 'l2', 'care', 'sales'] as const;
export type Queue = (typeof QUEUES)[number];

/**
 * Откуда пришло обращение или сообщение. Перечень только в коде (раздел 10.2). Каналы этапа 3 (ТЗ 19.13, веха C0):
 * telegram, whatsapp, chat (чат в виджете и на сайте), phone, test (заглушка канала, не в production).
 */
export const TICKET_SOURCES = ['portal', 'widget_web', 'widget_mobile', 'email', 'staff', 'telegram', 'whatsapp', 'chat', 'phone', 'test'] as const;
/** Источники каналов этапа 3: у сообщения показывается значок канала (CH-53). */
export const CHANNEL_SOURCES = ['telegram', 'whatsapp', 'chat', 'phone', 'test'] as const satisfies readonly (typeof TICKET_SOURCES)[number][];
export type TicketSource = (typeof TICKET_SOURCES)[number];

export const AUTHOR_TYPES = ['client', 'staff', 'system', 'ai', 'agent'] as const;
export type AuthorType = (typeof AUTHOR_TYPES)[number];

export const EVENT_KINDS = ['created', 'status', 'visibility', 'rated', 'priority', 'assignee', 'queue', 'due', 'rule', 'merge', 'type', 'module', 'snooze', 'bound', 'tag', 'dev_task', 'csat_review', 'ai_state', 'ai_answer', 'ai_handoff', 'ai_feedback', 'triage_accepted', 'known_problem', 'mode', 'call', 'missed_call'] as const;
/** События, которые клиент может видеть. Остальные база принимает только внутренними (миграция 0021). */
export const CLIENT_VISIBLE_EVENT_KINDS: readonly EventKind[] = ['created', 'status', 'visibility', 'rated', 'merge'];
/** Кто из сотрудников ведёт обращения: product только читает (ТЗ 5.2). */
export const STAFF_WRITE_ROLES = PERMISSIONS['tickets.write'].roles;
/** Ведёт ли роль обращения: одна проверка для экранов и ядра (HDT1, К4; решение 0554). */
export function canWriteTickets(role: string): boolean {
  return (STAFF_WRITE_ROLES as readonly string[]).includes(role);
}
/** Кто смотрит отчёты и разборы (CSAT, NPS, проверка ответов): Customer Care и администратор (HDT1, К5; решение 0554). */
export const REPORT_REVIEW_ROLES = PERMISSIONS['reports.review'].roles;
/** Кто ведёт обращения линии продаж (EXT1-5, решение 0348): роль продаж, Customer Care и администратор. */
export const SALES_LINE_ROLES = PERMISSIONS['tickets.sales_line'].roles;
/**
 * Может ли роль менять обращение этой линии (триггер hdt_tickets_staff_guard, миграция 0328): продажи только линию
 * продаж, первая и вторая линия не линию продаж, остальные роли, которые ведут обращения, любую.
 */
export function canHandleLine(role: string, queue: string): boolean {
  if (!(STAFF_WRITE_ROLES as readonly string[]).includes(role)) return false;
  if (role === 'sales') return queue === 'sales';
  return queue !== 'sales' || (SALES_LINE_ROLES as readonly string[]).includes(role);
}
/**
 * Может ли сотрудник этой роли быть исполнителем обращения линии: роль ведёт линию, а исполнитель второй линии и
 * Customer Care только из второй линии (решение 0031, п. 15; MR1). Одна проверка для "Назначить", правил и возврата
 * на первую линию (HDT2, Б16, Б17).
 */
export function canBeAssignee(role: string, queue: string): boolean {
  return canHandleLine(role, queue) && (queue === 'l1' || queue === 'sales' || isDevelopmentRole(role));
}
/** Кто ставит "В разработке" и возвращает обращение на первую линию (ТЗ 5.2, FR-LINE-04). */
export const DEVELOPMENT_ROLES = PERMISSIONS['tickets.develop'].roles;
/** Ведёт ли роль обращения второй линии: берёт, назначает и бывает их исполнителем (решение 0031, п.15; MR1). */
export function isDevelopmentRole(role: string): boolean {
  return (DEVELOPMENT_ROLES as readonly string[]).includes(role);
}
/** Кто видит срез показателей по организациям и выгрузку (решение 14); ещё руководители линий любой роли. */
export const METRICS_BREAKDOWN_ROLES = PERMISSIONS['metrics.breakdown'].roles;

/** Столбцы очереди, которые сотрудник может скрыть (MR12, решение 0509). Номер и тема видны всегда. */
export const QUEUE_HIDEABLE_COLUMNS = ['priority', 'status', 'sla', 'assignee'] as const;
export type QueueHideableColumn = (typeof QUEUE_HIDEABLE_COLUMNS)[number];
export type EventKind = (typeof EVENT_KINDS)[number];

/**
 * Переходы, которые сотрудник с этой ролью может сделать из статуса: таблица 7.2 за вычетом чужих прав.
 * Закрывает сотрудник только решённое (решение 5 плана M3): "Ждём вашего ответа" закрывает задача по молчанию.
 * Объединённое обращение закрыто навсегда (решение 4).
 */
export function allowedStaffTransitions(from: TicketStatus, role: string, opts: { merged?: boolean } = {}): TicketStatus[] {
  if (opts.merged || !(STAFF_WRITE_ROLES as readonly string[]).includes(role)) return [];
  const development = (DEVELOPMENT_ROLES as readonly string[]).includes(role);
  return TRANSITIONS[from].filter((to) => (to !== 'in_development' || development) && (to !== 'closed' || from === 'resolved'));
}

export const WATCHER_SOURCES = ['author', 'manual', 'staff'] as const;
export type WatcherSource = (typeof WATCHER_SOURCES)[number];

/** Проверка вложения: rejected значит настоящий тип не совпал с заявленным или запрещён (решение 0027). */
/** expired: файл удалён по сроку хранения, строка осталась (миграция 0133; ТЗ 14.6). */
export const SCAN_STATUSES = ['pending', 'clean', 'infected', 'rejected', 'expired'] as const;
export type ScanStatus = (typeof SCAN_STATUSES)[number];

/** Причины низкой оценки (FR-TK-11, решение 0026). */
export const CSAT_REASONS = ['slow', 'not_solved', 'unclear', 'other'] as const;
export type CsatReason = (typeof CSAT_REASONS)[number];

/**
 * Опрос NPS (план SQ1, шаг SQ1-1; решение 0421). Окно опроса: участника спрашивают не чаще раза в NPS_WINDOW_DAYS
 * дней и не раньше NPS_FIRST_AFTER_DAYS дней после вступления в организацию. "Спросить позже" откладывает опрос на
 * NPS_POSTPONE_DAYS дней; откладывание номер NPS_POSTPONE_MAX закрывает окно без ответа (skipped).
 */
export const NPS_STATES = ['postponed', 'skipped', 'answered'] as const;
export type NpsState = (typeof NPS_STATES)[number];
export const NPS_CHANNELS = ['portal', 'email'] as const;
export type NpsChannel = (typeof NPS_CHANNELS)[number];
export const NPS_WINDOW_DAYS = 90;
export const NPS_FIRST_AFTER_DAYS = 30;
export const NPS_POSTPONE_DAYS = 14;
export const NPS_POSTPONE_MAX = 2;
export const NPS_COMMENT_MAX = 2000;
export const NPS_REVIEW_MAX = 2000;
/** Группы NPS по оценке: 9-10 сторонники, 7-8 нейтральные, 0-6 критики. */
/** Настройка: показывать ли опрос NPS в кабинете (решение 0421, п. 7). Нет строки или не true: опрос выключен. */
export const NPS_SURVEY_SETTING = 'nps.survey_enabled';
export const NPS_GROUPS = ['promoter', 'passive', 'detractor'] as const;
export type NpsGroup = (typeof NPS_GROUPS)[number];

/** Какие загрузки можно прикрепить к сообщению: отклонённые и заражённые нельзя (решение 0027). */
export const ATTACHABLE_SCAN_STATUSES: readonly ScanStatus[] = ['pending', 'clean'];

/** Сколько файлов можно приложить к одному сообщению (FR-TK-13). */
export const MAX_FILES_PER_MESSAGE = 10;
/** Тегов на одном обращении не больше этого (проверка вехи M8, находка S2): список остаётся обозримым и помещается в тело вебхука. Тот же предел в триггере t_hdt_ticket_tags_guard. */
export const MAX_TICKET_TAGS = 20;

/**
 * Разрешённые файлы (FR-TK-13): расширение и тип, который хранится в строке и подписывается в ссылке.
 * SVG и HTML не принимаются никогда (раздел 14.3).
 */
export const ALLOWED_FILES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  heic: 'image/heic',
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
  txt: 'text/plain',
  log: 'text/plain',
  csv: 'text/csv',
  json: 'application/json',
  xml: 'application/xml',
  zip: 'application/zip',
  mp4: 'video/mp4',
};

/**
 * Типы, которые браузеры и системы присылают для тех же файлов (решение 0027). Они принимаются, но в строку
 * и подпись идёт тип из ALLOWED_FILES. Пустой тип и application/octet-stream принимаются для любого расширения.
 */
export const MIME_ALIASES: Readonly<Record<string, readonly string[]>> = {
  jpg: ['image/pjpeg'],
  jpeg: ['image/pjpeg'],
  heic: ['image/heif'],
  csv: ['application/vnd.ms-excel', 'application/csv', 'text/x-csv', 'text/comma-separated-values'],
  log: ['text/x-log'],
  json: ['text/json'],
  xml: ['text/xml'],
  zip: ['application/x-zip-compressed', 'application/x-zip'],
};

const RASTER: readonly DetectedType[] = ['png', 'jpeg', 'gif', 'webp'];

/**
 * Какие настоящие типы допустимы для заявленного (угроза T6, решение 0027). Офисные файлы нового формата и
 * OpenDocument это ZIP, старые doc, xls, ppt это OLE, тексты без нулевых байтов или в UTF-16 с меткой. Документ
 * нового формата с паролем лежит в контейнере OLE и не принимается: его нельзя проверить (пункт 20). Картинка с
 * чужим расширением (PNG в файле .jpg) принимается: это та же растровая картинка, в строку записывается её
 * настоящий тип. HTML, SVG и исполняемые файлы не допустимы нигде.
 */
export const ACCEPTED_TYPES: Readonly<Record<string, readonly DetectedType[]>> = {
  'image/png': RASTER,
  'image/jpeg': RASTER,
  'image/gif': RASTER,
  'image/webp': RASTER,
  'image/heic': ['heic'],
  'application/pdf': ['pdf'],
  'application/msword': ['ole'],
  'application/vnd.ms-excel': ['ole'],
  'application/vnd.ms-powerpoint': ['ole'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['zip'],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['zip'],
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': ['zip'],
  'application/vnd.oasis.opendocument.text': ['zip'],
  'application/vnd.oasis.opendocument.spreadsheet': ['zip'],
  'application/vnd.oasis.opendocument.presentation': ['zip'],
  'application/zip': ['zip'],
  'text/plain': ['text'],
  'text/csv': ['text'],
  'application/json': ['text'],
  'application/xml': ['text'],
  'video/mp4': ['mp4'],
  'audio/ogg': ['ogg'],
  // Голосовое из чата сайта (VC1-4, решение 0444): Opus в WebM и AAC в MP4 (Safari).
  'audio/webm': ['webm'],
  'audio/mp4': ['mp4'],
};

/**
 * Типы, которые принимаются только у сообщений из каналов (веха C1, CH-30): голосовое сообщение мессенджера. Форма
 * портала и письмо их не принимают (перечень FR-TK-13 не меняется). Звук в модель не уходит (19.17).
 */
export const CHANNEL_ONLY_FILES: Readonly<Record<string, string>> = { ogg: 'audio/ogg', webm: 'audio/webm', m4a: 'audio/mp4' };

/**
 * Почему файл не принят, если причину можно назвать клиенту (решение 0027, пункт 20): зашифрован (архив или
 * документ с паролем) или превышает пределы проверки (вложенность, число файлов, размер после распаковки).
 */
export type RejectReason = 'encrypted' | 'limits';

/** Подпись отказа для документа Office нового формата в контейнере OLE: так хранится документ с паролем. */
export const ENCRYPTED_OFFICE_SIGNATURE = 'encrypted_office';

/** Предел размера файла (FR-TK-13): 25 МБ, видео MP4 до 50 МБ. */
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 50 * 1024 * 1024;

/** Срок повторного открытия закрытого обращения, дней (FR-TK-12). Меняется настройкой tickets.reopen_days. */
const REOPEN_DAYS_DEFAULT = 14;
/** Срок повторного открытия из значения настройки: целое 0-365, иначе 14 (FR-TK-12). */
export function reopenDaysOf(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 365 ? value : REOPEN_DAYS_DEFAULT;
}
export const REOPEN_DAYS_SETTING = 'tickets.reopen_days';

/** Страница списка обращений. */
export const TICKET_PAGE_SIZE = 20;

/** Растровые картинки: только их можно показать миниатюрой (раздел 14.3: SVG и HTML всегда на скачивание). */
export const INLINE_IMAGE_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

/**
 * Что клиент открывает в браузере без скачивания (план GAP1, CR-8; решение 0525, выбор владельца 14.12): картинки в
 * окне просмотра поверх страницы, PDF во встроенном просмотрщике браузера на новой вкладке. Файл отдаёт хранилище со
 * своего адреса по ссылке на 60 секунд, как сотруднику (решение 16 плана M3). Остальное только скачивается.
 */
export const CLIENT_INLINE_TYPES: readonly string[] = [...INLINE_IMAGE_TYPES, 'application/pdf'];

/**
 * Типы голосовых сообщений (CH-30; VC1, решения 0441 и 0444): Telegram и WhatsApp присылают Ogg Opus, запись в чате
 * сайта даёт Opus в WebM (Chrome) или Ogg (Firefox) и AAC в MP4 (Safari). Сотрудник слушает их в плеере.
 */
export const VOICE_TYPES: readonly string[] = ['audio/ogg', 'audio/webm', 'audio/mp4'];

/** Сколько строк берёт один проход обхода загрузок: остальное возьмёт следующий через минуту. */
export const SWEEP_BATCH = 200;

/** Итог при решении (FR-AG-09): решено, обходной путь, не воспроизводится, дубль, работает как задумано, исправлено в версии. */
/** Присутствие на странице обращения (FR-AG-12): открыл или печатает. Отметка раз в 10 секунд, живёт 60 (решение 10). */
export const PRESENCE_MODES = ['viewing', 'typing'] as const;
export type PresenceMode = (typeof PRESENCE_MODES)[number];
export const PRESENCE_TTL_SEC = 60;
export const PRESENCE_TOUCH_SEC = 10;

/** Причины передачи на вторую линию (FR-LINE-03, решение 3 плана M3, подтверждено владельцем). */
export const TRANSFER_REASONS = ['needs_client_data', 'suspected_bug', 'client_configuration', 'data_fix', 'not_in_playbook', 'other'] as const;
export type TransferReason = (typeof TRANSFER_REASONS)[number];
/** Срок "взять в работу" для второй линии по приоритету, рабочих минут (FR-LINE-06): {"p1": 30}. Нет: срок первого ответа. */
export const PICKUP_SETTING = 'lines.pickup_minutes';
/** Из каких статусов первая линия передаёт обращение на вторую. */
export const TRANSFERABLE_STATUSES: readonly TicketStatus[] = ['new', 'in_progress', 'waiting_customer'];

/**
 * Можно ли правилу сменить очередь обращения (FR-AUTO-04; HDW1, находка К2): null, если можно, иначе код отказа.
 * Решённое и закрытое не двигается; с первой линии уходит только из статусов передачи; из разработки на первую линию
 * не возвращается. Одна проверка для применения правила (ruleSetQueueTx) и пробного прогона (describeAction).
 */
export function queueChangeRefusal(status: TicketStatus, from: Queue, to: Queue): 'transition_refused' | null {
  if (SETTLED_STATUSES.includes(status)) return 'transition_refused';
  if (from === 'l1' && !TRANSFERABLE_STATUSES.includes(status)) return 'transition_refused';
  // В продажи и из продаж только из тех статусов, что у сотрудника (transferSalesTx; HDT2, Б24).
  if ((from === 'sales') !== (to === 'sales') && !TRANSFERABLE_STATUSES.includes(status)) return 'transition_refused';
  if (to === 'l1' && status === 'in_development') return 'transition_refused';
  return null;
}

/** Итоги, которые сотрудник выбирает сам при "Решено". */
export const STAFF_RESOLUTION_TYPES = ['solved', 'workaround', 'not_reproducible', 'duplicate', 'by_design', 'fixed_in_version'] as const;
/** Все итоги: withdrawn ("Вопрос снят клиентом") ставит только закрытие по просьбе клиента (решение 0317). */
// no_response ("Клиент не ответил") ставит только автозакрытие из "Ждём вашего ответа" (HDT1, Б7; решение 0555).
export const RESOLUTION_TYPES = [...STAFF_RESOLUTION_TYPES, 'withdrawn', 'no_response'] as const;
/** Итоги без решения: не входят в "решено" и сроки решения, оценку не просят (решения 0317, 0555). */
export const UNSOLVED_RESOLUTIONS: readonly string[] = ['withdrawn', 'no_response'];
export type ResolutionType = (typeof RESOLUTION_TYPES)[number];

/** Дальше этого обращение не откладывается: отложение не заменяет закрытие. */
export const MAX_SNOOZE_DAYS = 365;

/**
 * Сроки напоминания и автозакрытия в рабочих днях (FR-TK-10, FR-TK-15, решение 24 вехи M4): настройки
 * администратора в hdc_settings, по умолчанию значения ТЗ.
 */
export const WAITING_REMINDER_SETTING = 'notify.waiting_reminder_days';
export const AUTOCLOSE_RESOLVED_SETTING = 'tickets.autoclose_resolved_days';
export const AUTOCLOSE_WAITING_SETTING = 'tickets.autoclose_waiting_days';
/** Регулярное обновление клиента по обращению "В разработке" (FR-SLA-09): не реже раза в столько рабочих дней. */
export const UPDATE_DUE_SETTING = 'sla.update_interval_days';
export const DAY_SETTINGS_DEFAULT = {
  [WAITING_REMINDER_SETTING]: 3,
  [AUTOCLOSE_RESOLVED_SETTING]: 5,
  [AUTOCLOSE_WAITING_SETTING]: 7,
  [UPDATE_DUE_SETTING]: 5,
} as const;
/** Уведомлять исполнителя, когда срок близок (FR-SLA-06; решение 0666). Настройки нет: уведомлять. */
export const NOTIFY_SOON_SETTING = 'sla.notify_soon';
/** Допустимые значения сроков в рабочих днях. */
export const DAY_SETTING_MIN = 1;
export const DAY_SETTING_MAX = 30;

/**
 * Мини-игра, пока клиент ждёт ответа в живом чате (план GAME1, решение 0460): настройка администратора в hdc_settings,
 * значение { enabled, seconds }. Нет строки или выключено: игра не предлагается. seconds - через сколько секунд
 * после сообщения клиента без ответа показать приглашение.
 */
export const WAIT_GAME_SETTING = 'chat.wait_game';
export const WAIT_GAME_SECONDS_MIN = 10;
export const WAIT_GAME_SECONDS_MAX = 120;
export const WAIT_GAME_DEFAULT = { enabled: false, seconds: 10 } as const;

/** История обращения читается частями (аудит 23.11.2026, находка P11): сколько записей в одной части. */
export const TIMELINE_PAGE = 50;
/** Больше стольких записей истории страница не показывает за один раз. */
export const TIMELINE_MAX = 1000;

// --- AI-помощник первой линии (веха M5b, решения 4, 9, 13, 14) ---

/** Состояние помощника в обращении: none (не отвечает), active (отвечает), handed_off (передал), resolved_by_ai (клиент нажал "Помогло"). */
export const AI_STATES = ['none', 'active', 'handed_off', 'resolved_by_ai'] as const;
export type AiState = (typeof AI_STATES)[number];

/** Причины передачи (FR-AI-14 и уточнения no_text, language). Тот же перечень, что в модуле hda. */
export const AI_HANDOFF_REASONS = [
  'customer_request',
  'not_helped',
  'no_solution',
  'restricted_topic',
  'p1',
  'low_confidence',
  'reply_limit',
  'ai_failure',
  'ai_disabled',
  'ai_limit',
  'no_text',
  'language',
  // M5c (решения 22, 23): ответ известной проблемой и сообщение о сбое, затем передача.
  'known_problem',
  'outage',
  // HDA1 (решение 0564): публичный ответ сотрудника останавливает помощника, сообщения клиенту нет.
  'staff_replied',
] as const;
export type AiHandoffReason = (typeof AI_HANDOFF_REASONS)[number];

/** Не больше трёх ответов помощника на обращение (FR-AI-09). */
export const AI_REPLY_LIMIT = 3;
/**
 * Предел ответов помощника по виду канала последнего сообщения клиента (ТЗ 19.10 "3, настраивается на канал"; веха C4,
 * ответ владельца 0269, п. 4): настройка { канал: 1..3 }, нет значения - 3. Выше общего предела FR-AI-09 не поднимается.
 */
export const AI_REPLY_LIMITS_SETTING = 'ai.reply_limits';
export const AI_REPLY_CHANNELS = ['portal', 'telegram', 'whatsapp', 'chat'] as const;
export type AiReplyChannel = (typeof AI_REPLY_CHANNELS)[number];
/** Вид канала по источнику сообщения: портал, виджет и почта считаются порталом. */
export const aiReplyChannelOf = (source: string | null | undefined): AiReplyChannel =>
  source === 'telegram' || source === 'whatsapp' || source === 'chat' ? source : 'portal';
/** Предел из значения настройки: целое 1..3, иначе общий предел. */
export function aiReplyLimitOf(setting: unknown, channel: AiReplyChannel): number {
  const value = setting && typeof setting === 'object' ? (setting as Record<string, unknown>)[channel] : undefined;
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= AI_REPLY_LIMIT ? value : AI_REPLY_LIMIT;
}
/** Помощник молчит дольше этого: обращение стоит в "Новых" первой линии (решение 5, слой в). */
export const AI_SILENCE_SEC = 90;

/**
 * Сообщение помощника: ссылки, а не текст (решение 9). answer: вступление и решение; clarify: вопрос между двумя
 * решениями; handoff: передача сотруднику со сроком; ack: подтверждение без знака Теза (FR-AI-15, при ai_disabled и
 * ai_limit). Заголовок и шаги решения показ берёт из hdk_published. M5c (решения 22, 23): known_problem: ответ
 * известной проблемой (номер; название, статус и обходной путь показ берёт из hdp_problems_public), outage: сообщение о
 * действующем объявлении "сбой" (текст из hdp_announcement_translations).
 */
export type AiPayload =
  // runId: вызов модели, по которому написано сообщение (HDA2, К4): отметка "неверно" и разбор находят его точно.
  // Клиенту не показывается. У сообщений до HDA2 его нет.
  | { kind: 'answer'; introId: string; articleId: string; articleNumber: number; locale: string; runId?: string }
  | { kind: 'clarify'; introId: string; options: { articleId: string; articleNumber: number }[]; locale: string; runId?: string }
  | { kind: 'handoff'; reason: AiHandoffReason; questionIds: string[]; dueOn: string | null; startOn: string | null; locale: string }
  | { kind: 'ack'; reason: AiHandoffReason; dueOn: string | null; startOn: string | null; locale: string }
  | { kind: 'known_problem'; problemNumber: number; locale: string }
  | { kind: 'outage'; announcementId: string; locale: string };

/**
 * Откуда пришло обращение, которое сотрудник завёл от имени клиента (план M9, задача 3, решение 12; ТЗ 16.7): Telegram,
 * телефон, письмо сотруднику, а не на адрес поддержки, Jira, другое. Миграция 0125.
 */
export const INTAKE_CHANNELS = ['telegram', 'phone', 'email_direct', 'jira', 'other'] as const;
export type IntakeChannel = (typeof INTAKE_CHANNELS)[number];

/** Удаление вложений по сроку хранения (ТЗ 14.6): без строки или не true задача только считает. */
export const RETENTION_ENABLED_SETTING = 'retention.client_data_enabled';
/** Удаление обращений по сроку (решение 0511): по умолчанию выключено, отдельно от удаления вложений. */
export const RETENTION_TICKETS_SETTING = 'retention.tickets_enabled';

/** Настройка hdc_settings со списком пилотных организаций для сводки пилота (план M9, решение 11). */
export const PILOT_ORGS_SETTING = 'pilot.org_ids';
/** Пилотных организаций не больше: решение ТЗ 77 называет 3-5. */
export const PILOT_ORGS_MAX = 20;

/**
 * Строки сводки пилота: восемь показателей таблицы ТЗ 16.7 и два числа решения ТЗ 83: доля пришедших мимо портала в
 * Telegram и доля вопросов с готовым ответом в знаниях (knowledge_share, волна W9, решение 0184).
 * Закрытые помощником показаны двумя долями (решение 0146): ai_resolved от обращений, которые вёл помощник (с целью
 * 16.7), и ai_resolved_all от всех обращений пилотных клиентов, справочно без цели.
 */
export const PILOT_METRICS = ['portal_share', 'first_response', 'resolution', 'ai_resolved', 'ai_resolved_all', 'ai_flagged', 'csat_high', 'leaks', 'ai_cost', 'telegram_share', 'knowledge_share'] as const;
export type PilotMetricKey = (typeof PILOT_METRICS)[number];

/**
 * Цели пилота из таблицы ТЗ 16.7 (их можно поменять до начала пилота). min: значение не ниже цели, max: не выше.
 * Расходы на AI: 100 долларов в месяц, сводка пересчитывает цель на длину периода (30 дней = месяц).
 * Инциденты утечки считаются в журнале инцидентов вне портала, у двух чисел решения 83 цели нет.
 */
/** Цель "решение в срок" (план ST1, Б4; решение 0570): стратегия Smartup требует больше 95% к концу 2027 года. */
export const RESOLUTION_TARGET_SETTING = 'metrics.resolution_target';
export const RESOLUTION_TARGET_DEFAULT = 90;
export const RESOLUTION_TARGET_MIN = 80;

/** Цель из настройки: целое от RESOLUTION_TARGET_MIN до 100, иначе значение по умолчанию. */
export function resolutionTargetOf(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= RESOLUTION_TARGET_MIN && value <= 100 ? value : RESOLUTION_TARGET_DEFAULT;
}

export const PILOT_TARGETS: Record<PilotMetricKey, { target: number | null; direction: 'min' | 'max' | null }> = {
  portal_share: { target: 90, direction: 'min' },
  first_response: { target: 95, direction: 'min' },
  // Цель из настройки metrics.resolution_target (план ST1, Б4): по умолчанию 90%, с июля 2027 года администратор ставит 95%.
  resolution: { target: RESOLUTION_TARGET_DEFAULT, direction: 'min' },
  ai_resolved: { target: 15, direction: 'min' },
  ai_resolved_all: { target: null, direction: null },
  ai_flagged: { target: 5, direction: 'max' },
  csat_high: { target: 80, direction: 'min' },
  leaks: { target: 0, direction: null },
  ai_cost: { target: 100, direction: 'max' },
  telegram_share: { target: null, direction: null },
  knowledge_share: { target: null, direction: null },
};
/** Ниже этой доли закрытых помощником без сотрудника помощник пересматривается (ТЗ 16.7). */
export const PILOT_AI_RESOLVED_REVIEW = 5;

/**
 * Чек-лист проверки ответов сотрудника (план SQ1, шаг SQ1-5; решение 0425). Порядок пунктов - порядок на экране и в
 * колонках таблицы hdt_qa_reviews. Каждый пункт 0 нет, 1 частично, 2 да; итог сумма x 10, критическая ошибка 0.
 */
export const QA_CRITERIA = ['understood', 'correct', 'clarity', 'tone', 'process'] as const;
export type QaCriterion = (typeof QA_CRITERIA)[number];
export const QA_POINTS = [0, 1, 2] as const;
export const QA_COMMENT_MAX = 2000;
/** Обращений одного сотрудника в выборке на проверку за период. */
export const QA_SAMPLE_PER_AGENT = 5;
/** Строк выборки на странице. */
export const QA_SAMPLE_MAX = 60;
/** Проверок в списке страницы. */
export const QA_REVIEWS_MAX = 300;
