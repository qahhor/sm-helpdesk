import * as z from 'zod';
import { LOCALES } from '@/i18n/locales';
import { cleanUserText } from '@/modules/hdc/pref';
import { HUMAN_STAFF_ROLES } from '@/modules/hdu/pref';
import { HdtError } from './error';
import { CSAT_REASONS, IMPACTS, INTAKE_CHANNELS, MAX_SNOOZE_DAYS, PRESENCE_MODES, PRIORITIES, QUEUE_HIDEABLE_COLUMNS, STAFF_RESOLUTION_TYPES, TICKET_SOURCES, TICKET_STATUSES, TICKET_TYPES, TRANSFER_REASONS, VISIBILITIES } from './pref';
import { QUEUE_KEYS, QUEUE_SORTS } from './core/agent-queue-keys';

// Схемы входных данных модуля hdt. Каждая точка входа разбирает свой вход схемой (ТЗ 9.4, правило 7).

/** Пустая строка из формы считается отсутствием значения. */
const optional = <T extends z.ZodType>(schema: T) => z.preprocess((value) => (value === '' || value === null ? undefined : value), schema.optional());

/** Номер обращения числом или строкой из формы. */
export const numberInput = z.coerce.number().int().positive().max(999_999_999_999);

export const createTicketInput = z.object({
  description: z.string().overwrite(cleanUserText).trim().min(1).max(20000),
  title: optional(z.string().overwrite(cleanUserText).trim().min(1).max(200)),
  type: z.enum(TICKET_TYPES),
  impact: z.enum(IMPACTS),
  visibility: z.enum(VISIBILITIES).default('org'),
  moduleId: optional(z.uuid()),
  relatedNumber: optional(numberInput),
  // Предел в 10 файлов проверяет сервис своим кодом (too_many_files), схема отсекает только явный мусор.
  attachmentIds: z.array(z.uuid()).max(100).default([]),
  locale: z.enum(LOCALES),
  // Форма открыта из загрузчика виджета (режим B, решение 12): только показатели, на права не влияет.
  widget: optional(z.literal('1')),
  // Подсказки режима B строкой JSON, разбираются modeBContext. Без признака виджета не используются.
  context: optional(z.string().max(4096)),
});

/** Строка подсказки виджета (решение 11 плана M6): код модуля и экрана из букв, цифр и знаков _.:- до 64 знаков. */
const HINT_CODE = /^[A-Za-z0-9_.:-]{1,64}$/;
const hintText = (max: number) => optional(z.string().overwrite(cleanUserText).trim().min(1).max(max));

/**
 * Контекст обращения из подсказок виджета (план M6, решения 10 и 11). Подсказки не подписаны: они идут только в поля
 * контекста, сигнатуру и предзаполнение и никогда не влияют на права. Платформу берёт сервер из токена, а не отсюда.
 */
const widgetContextInput = z.strictObject({
  moduleCode: optional(z.string().regex(HINT_CODE)),
  screen: optional(z.string().regex(HINT_CODE)),
  version: hintText(32),
  errorCode: hintText(64),
  errorText: hintText(2000),
});

/**
 * Контекст режима B (план M6, задача 8; решение 11): форма портала присылает подсказки загрузчика строкой JSON. Каждое
 * поле проверяется отдельно, неверное отбрасывается, остальные остаются; испорченная строка даёт пустой контекст.
 */
export function modeBContext(raw: unknown): Record<string, string> {
  if (typeof raw !== 'string' || raw.length > 4096) return {};
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return {};
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const source = value as Record<string, unknown>;
  const context: Record<string, string> = {};
  for (const [key, schema] of Object.entries(widgetContextInput.shape)) {
    const parsed = schema.safeParse(source[key]);
    if (parsed.success && typeof parsed.data === 'string') context[key] = parsed.data;
  }
  return context;
}

/**
 * Обращение из виджета (план M6, задача 5): описание "Что вы делали перед ошибкой?", необязательные модуль, тип и
 * влияние (по умолчанию ошибка, серьёзно мешает), файлы, контекст. Поля организации и автора не принимаются:
 * лишний ключ отклоняет схему. Тема строится из описания, как на портале.
 */
export const widgetTicketInput = z.strictObject({
  description: z.string().overwrite(cleanUserText).trim().min(1).max(20000),
  type: z.enum(TICKET_TYPES).default('bug'),
  impact: z.enum(IMPACTS).default('major'),
  visibility: z.enum(VISIBILITIES).default('org'),
  moduleId: optional(z.uuid()),
  attachmentIds: z.array(z.uuid()).max(100).default([]),
  locale: z.enum(LOCALES),
  context: widgetContextInput.default({}),
  suggestSession: optional(z.uuid()),
});

export const listTicketsInput = z.object({
  scope: z.enum(['mine', 'org']).default('org'),
  status: optional(z.enum([...TICKET_STATUSES, 'client_turn'] as const)),
  type: optional(z.enum(TICKET_TYPES)),
  q: optional(z.string().trim().min(1).max(100)),
  cursor: optional(z.string().max(200)),
});

const body = z.string().overwrite(cleanUserText).trim().min(1).max(20000);

/**
 * Ключ сообщения, созданный устройством клиента (веха C7, поток Д; решение 0277): повтор отправки с тем же ключом
 * сервер узнаёт и второго сообщения не пишет. Только UUID: устройство создаёт его crypto.randomUUID().
 */
const clientKeyInput = optional(z.uuid());

export const replyInput = z.object({ number: numberInput, body, attachmentIds: z.array(z.uuid()).max(100).default([]), clientKey: clientKeyInput });

/** Сообщение в онлайн-чат (веха C3, CH-36): текст, загрузки, язык нового обращения. Организация и автор из актора. */
/** Догрузка чата: сообщения после указанного (C3, CH-41, CH-42). */
export const chatViewInput = z.object({ after: optional(z.uuid()), state: optional(z.literal('1')) }).strict();

// context: подсказки экрана Smartup из виджета (C3, решение 2), берутся только у первого сообщения из виджета.
// number: страница обращения-чата в портале пишет в своё обращение (C7, поток Д: отправка с ключом клиента вместо формы).
export const chatMessageInput = z
  .object({ body, attachmentIds: z.array(z.uuid()).max(100).default([]), locale: z.enum(LOCALES).default('ru'), context: widgetContextInput.optional(), number: optional(numberInput), clientKey: clientKeyInput })
  .strict();

export const reopenInput = z.object({ number: numberInput, body: optional(body) });

/** Оценка 1..5, при 1-3 причина обязательна (FR-TK-11). */
export const rateInput = z
  .object({
    number: numberInput,
    score: z.coerce.number().int().min(1).max(5),
    reason: optional(z.enum(CSAT_REASONS)),
    comment: optional(z.string().overwrite(cleanUserText).trim().min(1).max(2000)),
  })
  .refine((value) => value.score > 3 || value.reason !== undefined);

export const visibilityInput = z.object({ number: numberInput, visibility: z.enum(VISIBILITIES) });

/**
 * Знаки, которых не должно быть в имени файла: путь, управляющие, разделители строк и невидимые форматирующие
 * (смена направления текста подменяет расширение для глаза: "photo\u202Egnp.txt" выглядит как "phototxt.png").
 * Соединители нулевой ширины U+200C и U+200D законны: из них состоят эмодзи и слова некоторых языков.
 */
const FILE_NAME_FORBIDDEN = /[\p{Cc}\u2028\u2029/\\]|(?![\u200C\u200D])\p{Cf}/u;

/**
 * Запрос ссылки на загрузку. Имя файла без пути, управляющих и невидимых знаков. Пределы размера и тип проверяет
 * сервис своими кодами (file_too_large, file_not_allowed), схема отсекает только явный мусор.
 */
export const presignUploadInput = z.object({
  fileName: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .refine((name) => !FILE_NAME_FORBIDDEN.test(name)),
  size: z.coerce.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  mime: optional(z.string().trim().max(127)),
});

export const attachmentIdInput = z.uuid();

/** Разбирает вход схемой. Неверный вход превращается в ошибку модуля с кодом invalid_input. */
// --- Рабочее место (план M3) ---

/**
 * Отбор очереди (UX-A-09; решение 0296, п. 11; решение 0303): приоритет, статус и канал из перечней; исполнитель "me"
 * (сам сотрудник: подставляется из актора), "none" (без исполнителя) или идентификатор сотрудника. Отбор только сужает
 * очередь: условие очереди и политики RLS остаются. Организация (план UX8, решение 4): обращения одной организации из
 * тех, что сотрудник и так видит; это отбор, а не идентичность актора.
 */
const queueFilterFields = {
  priority: optional(z.enum(PRIORITIES)),
  status: optional(z.enum(TICKET_STATUSES)),
  assignee: optional(z.union([z.literal('me'), z.literal('none'), z.uuid()])),
  channel: optional(z.enum(TICKET_SOURCES)),
  org: optional(z.uuid()),
};

/** Очередь, сортировка и строка поиска рабочего места (FR-AG-01, FR-AG-10). */
export const queueInput = z.object({
  queue: z.enum(QUEUE_KEYS).default('new'),
  sort: z.enum(QUEUE_SORTS).default('sla'),
  q: optional(z.string().trim().min(1).max(200)),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  // Тег из справочника (FR-AUTO-13): в очереди остаются обращения с этим тегом.
  tag: optional(z.uuid()),
  // Ключ последней строки прошлой страницы (план HDT1, М4): значение сортировки с микросекундами ("-", если его нет:
  // срок или ожидание клиента пусты) и идентификатор обращения.
  after: optional(z.string().regex(/^(?:\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z|-)_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/).refine((value) => value.startsWith('-_') || !Number.isNaN(Date.parse(value.slice(0, 23) + 'Z')))),
  ...queueFilterFields,
});

const savedFilterName = z.string().overwrite(cleanUserText).trim().min(1).max(80);

export const savedFilterInput = z.object({
  name: savedFilterName,
  // Текст поиска хранится в jsonb: невидимые и управляющие знаки убираются, как у названия (волна 7, S-T). Тег и
  // организация сохраняются вместе с отбором (план UX8, решение 4): запрос хранится как JSON, миграция не нужна.
  query: z.object({ queue: z.enum(QUEUE_KEYS), sort: z.enum(QUEUE_SORTS).optional(), q: z.string().overwrite(cleanUserText).trim().max(200).optional(), tag: optional(z.uuid()), ...queueFilterFields }),
  isShared: z.boolean().default(false),
  shareRole: z.enum(HUMAN_STAFF_ROLES).optional(),
}).refine((row) => !row.shareRole || row.isShared);

/** Скрытые столбцы своей очереди (MR12, решение 0509): повторы убираются, порядок как в перечне. */
export const queueViewInput = z.object({
  hidden: z.array(z.enum(QUEUE_HIDEABLE_COLUMNS)).max(QUEUE_HIDEABLE_COLUMNS.length).transform((list) => QUEUE_HIDEABLE_COLUMNS.filter((column) => list.includes(column))),
});

/** Переименование своего сохранённого списка (план UX8, решение 4): только название, условия не меняются. */
export const renameFilterInput = z.object({ filterId: z.uuid(), name: savedFilterName });

/** seenVersion: версия обращения, которую видел сотрудник на странице (FR-AG-12). Не передана: проверки нет. */
const seenVersion = optional(z.iso.datetime());

export const assignInput = z.object({ number: numberInput, assigneeId: z.uuid().nullable(), seenVersion });

/** Закрыть по просьбе клиента (решение 0317): номер и версия страницы. */
export const closeOnRequestInput = z.object({ number: numberInput, seenVersion });

export const statusInput = z.object({
  number: numberInput,
  to: z.enum(TICKET_STATUSES),
  // Итог "Вопрос снят клиентом" выбрать нельзя: его ставит только закрытие по просьбе клиента (решение 0317).
  resolution: optional(z.enum(STAFF_RESOLUTION_TYPES)),
  version: optional(z.string().overwrite(cleanUserText).trim().min(1).max(50)),
  seenVersion,
});

/** Причина обязательна (FR-SLA-03): пустую сервис отклоняет кодом reason_required, а не invalid_input. */
export const priorityInput = z.object({
  number: numberInput,
  priority: z.enum(PRIORITIES),
  reason: z.string().overwrite(cleanUserText).trim().max(500),
  seenVersion,
});

export const typeInput = z.object({ number: numberInput, type: z.enum(TICKET_TYPES), seenVersion });
export const moduleInput = z.object({ number: numberInput, moduleId: z.uuid().nullable(), seenVersion });

export const snoozeInput = z.object({
  number: numberInput,
  until: z.coerce
    .date()
    .nullable()
    .refine((value) => value === null || (value.getTime() > Date.now() && value.getTime() < Date.now() + MAX_SNOOZE_DAYS * 86_400_000)),
  seenVersion,
});

const mentionPicks = z.array(z.strictObject({
  index: z.number().int().min(0).max(19999),
  length: z.number().int().min(1).max(19999),
  userId: z.uuid(),
})).max(10000).default([]);

/**
 * Ответ клиенту или внутренняя заметка (FR-AG-03). seenVersion: время последнего изменения, которое видел агент
 * (FR-AG-12). "Ждём ответа клиента" бывает только у ответа клиенту.
 */
export const staffMessageInput = z
  .object({
    number: numberInput,
    body,
    internal: z.boolean(),
    mentionPicks,
    attachmentIds: z.array(z.uuid()).max(100).default([]),
    waitForClient: z.boolean().default(false),
    seenVersion: z.iso.datetime(),
    // Канал ответа (веха C0, CH-11): диалог канала или пусто ("только портал"). Заметка в канал не уходит.
    channelThreadId: z.uuid().nullable().default(null),
    // Машинный перевод ответа на язык клиента (веха CMP1-1, часть В; решение 0350): body это перевод, который сотрудник
    // проверил; original его текст до перевода, только для сотрудников; mark пометка на языке обращения, её
    // дописывает код. Без отметки "Проверил" перевод не уходит.
    translation: z
      .strictObject({ original: body, locale: z.enum(['ru', 'uz', 'en']), mark: z.string().trim().min(1).max(300), reviewed: z.literal(true) })
      .nullable()
      .default(null),
  })
  .refine((data) => data.internal || data.mentionPicks.length === 0)
  .refine((data) => !(data.internal && data.waitForClient))
  .refine((data) => !(data.internal && data.channelThreadId))
  .refine((data) => !(data.internal && data.translation));

/** Черновик: пустой текст удаляет черновик. */
export const draftInput = z.object({ number: numberInput, body: z.string().overwrite(cleanUserText).trim().max(20000), internal: z.boolean(), mentionPicks })
  .refine((data) => data.internal || data.mentionPicks.length === 0);

// reply: сотрудник печатает публичный ответ, а не заметку: клиенту живого чата сигнал "поддержка печатает" (C3, решение 11).
export const presenceInput = z.object({ number: numberInput, mode: z.enum(PRESENCE_MODES), reply: z.boolean().optional() });

/** Загрузка сотрудника: организация файла берётся из обращения, поэтому нужен его номер. */
export const staffPresignInput = z.union([presignUploadInput.extend({ number: numberInput }), presignUploadInput.extend({ orgId: z.uuid() })]);

/** Передача на вторую линию (FR-LINE-03): причина из списка, что проверено, что требуется. Пункты памятки по желанию. */
export const transferInput = z.object({
  number: numberInput,
  reason: z.enum(TRANSFER_REASONS),
  checked: z.string().overwrite(cleanUserText).trim().min(1).max(2000),
  needed: z.string().overwrite(cleanUserText).trim().min(1).max(2000),
  checklist: z.array(z.string().overwrite(cleanUserText).trim().min(1).max(300)).max(50).default([]),
});

/** Возврат на первую линию (FR-LINE-04): пояснение обязательно. */
export const returnInput = z.object({ number: numberInput, explanation: z.string().overwrite(cleanUserText).trim().min(1).max(2000) });

/** Передать в продажи или вернуть поддержке (EXT1-5, решение 0348): с пояснением, как возврат на первую линию. */
export const salesTransferInput = z.object({ number: numberInput, to: z.enum(['sales', 'l1']), explanation: z.string().overwrite(cleanUserText).trim().min(1).max(2000) });

/** Объединить дубль с основным (FR-AG-07). */
export const mergeInput = z.object({ number: numberInput, intoNumber: numberInput });

/** Массовые действия в списке (FR-AG-20): до 100 обращений; на вторую линию только с запиской, на первую с пояснением. */
const bulkNumbers = z.array(numberInput).min(1).max(100);
export const bulkInput = z.union([
  z.object({ action: z.literal('assign'), numbers: bulkNumbers, assigneeId: z.uuid().nullable() }),
  z.object({ action: z.literal('duplicate'), numbers: bulkNumbers, intoNumber: numberInput }),
  z.object({
    action: z.literal('queue'),
    numbers: bulkNumbers,
    to: z.literal('l2'),
    reason: z.enum(TRANSFER_REASONS),
    checked: z.string().overwrite(cleanUserText).trim().min(1).max(2000),
    needed: z.string().overwrite(cleanUserText).trim().min(1).max(2000),
  }),
  z.object({ action: z.literal('queue'), numbers: bulkNumbers, to: z.literal('l1'), explanation: z.string().overwrite(cleanUserText).trim().min(1).max(2000) }),
]);

/** Обращение от имени клиента (FR-AG-08): организация и участник выбраны сотрудником, остальное как у клиента. */
export const staffCreateInput = createTicketInput.omit({ relatedNumber: true, widget: true, context: true }).extend({
  orgId: z.uuid(),
  authorId: z.uuid(),
  assigneeId: optional(z.uuid()),
  priority: optional(z.enum(PRIORITIES)),
  // Откуда пришло мимо портала: обязательно (план M9, решение 12).
  intakeChannel: z.enum(INTAKE_CHANNELS),
});

/** Страница списка благодарностей. */
/** "Не открыли обращение" (HDT2, М24): ключ последней показанной строки "микросекунды.идентификатор", без смещения. */
export const thanksInput = z.object({ q: z.string().trim().max(100).optional(), after: z.string().regex(/^\d{1,17}\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/).optional() });

/** Следующее обращение очереди (FR-AG-17). */
export const nextInput = queueInput.extend({ queue: z.enum(QUEUE_KEYS).default('mine'), afterNumber: numberInput });

export function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new HdtError('invalid_input');
  return result.data;
}
