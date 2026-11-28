import * as z from 'zod';

// Модуль hdn: чистые правила экрана "Очередь писем" (FR-ADM-08; план W9, задача 1, решения 2 и 3). Без обращений
// к базе: их проверяют модульные тесты.

/** Вкладки экрана: отправленные, ошибки доставки, входящие на проверке. */
export const QUEUE_TABS = ['sent', 'failed', 'inbound'] as const;
export type QueueTab = (typeof QUEUE_TABS)[number];

/** Каналы очереди исходящих. По умолчанию почта. */
export const QUEUE_CHANNELS = ['email', 'telegram'] as const;
export type QueueChannel = (typeof QUEUE_CHANNELS)[number];

/** Строк на странице. */
export const QUEUE_PAGE = 50;
/** Счётчик вкладки считает строки за столько суток. */
export const QUEUE_COUNT_DAYS = 7;
/** Письмо без разбора старше стольких минут показывается среди входящих на проверке. */
export const INBOUND_STALE_MIN = 15;
/** Повтор отправки: не больше стольких строк за одно действие (план W9, задача 1b). */
export const RETRY_MAX = 50;
/** Повтор отправки: строку очереди старше стольких суток снова не отправить (решение 0186 п. 5; то же в миграции 0139). */
export const RETRY_MAX_AGE_DAYS = 7;
/** Причина недоставки на экране не длиннее стольких знаков. */
export const REASON_MAX = 200;

/** Причины, которые экран переводит строками messages: события доставки почтового сервиса (решение 21 вехи M4). */
export const REASON_CODES = ['bounced', 'complained', 'failed', 'delayed'] as const;
export type ReasonCode = (typeof REASON_CODES)[number];

export type QueueReason = { code: ReasonCode | null; detail: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// Время строки в микросекундах от начала эпохи: миллисекунд JavaScript мало, строки одной миллисекунды потерялись бы.
const cursorSchema = z.string().max(60).regex(/^\d{1,17}\.[0-9a-f-]{36}$/);

export type QueueCursor = { micros: string; id: string };

export function formatQueueCursor(micros: string, id: string): string {
  return `${micros}.${id}`;
}

/** Ключ листания из адреса страницы. Неверный ключ: null, то есть первая страница. */
export function parseQueueCursor(value: unknown): QueueCursor | null {
  const parsed = cursorSchema.safeParse(value);
  if (!parsed.success) return null;
  const [micros, id] = parsed.data.split('.') as [string, string];
  return UUID.test(id) ? { micros, id } : null;
}

/**
 * Причина из last_error: известный код события доставки отдельно (его переводит страница), остальное как есть,
 * обрезанным текстом. Разметку экран не исполняет: строка выводится как текст.
 */
export function queueReason(raw: string | null): QueueReason | null {
  if (!raw) return null;
  const match = /^([a-z]+)(?::\s*([\s\S]*))?$/.exec(raw);
  const code = match && (REASON_CODES as readonly string[]).includes(match[1] as string) ? (match[1] as ReasonCode) : null;
  const detail = code ? (match?.[2] ?? '') : raw;
  return { code, detail: detail.slice(0, REASON_MAX) };
}
