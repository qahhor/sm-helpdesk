// Модуль hdc, слой pref: константы и коды (docs/naming.md, раздел 5).

import type { AuditAction } from '@/audit-registry';

export { can, type Permission, PERMISSIONS } from './permissions';

/**
 * Виды объектов журнала аудита. Закрытый перечень, как у действий: запись с другим видом отклоняется, экран журнала
 * отбирает по любому виду из перечня (аудит удобства 06.12.2026, А1; решение 0290). Новый вид добавляется сюда и
 * подписью в messages (agent.settings.audit.objectTypes).
 */
export const AUDIT_OBJECT_TYPES = [
  'staff', 'server', 'membership', 'invitation', 'user', 'session', 'organization', 'sender', 'retention', 'setting',
  'ticket', 'attachment', 'module', 'sla_policy', 'business_calendar', 'playbook', 'reply_template', 'tag', 'rule',
  'webhook', 'webhook_secret', 'macro', 'dev_task', 'metrics', 'queue', 'ops_backup', 'outbox', 'search', 'audit_log',
  'channel_account', 'channel_secret', 'channel_thread', 'call',
  'agent_token', 'agent_report', 'candidate', 'code_analysis', 'code_entry', 'code_module_note', 'code_scan',
  'solution', 'solution_file', 'article', 'kb_space', 'kb_section', 'kb_tag', 'kb_redirect', 'kb_template', 'kb_staff_note',
  'kb_reusable_block', 'kb_media', 'kb_gap', 'kb_glossary_term', 'kb_export', 'kb_import', 'kb_import_item', 'kb_release',
  'kb_inventory',
  'idea', 'idea_attachment', 'idea_comment', 'idea_cycle',
  'problem', 'known_problem', 'announcement',
  'nps_response',
] as const;

export type AuditObjectType = (typeof AUDIT_OBJECT_TYPES)[number];

/**
 * Чтения в журнале: след просмотра, а не изменение. Экран журнала по умолчанию их не показывает, они видны флажком
 * или отбором по самому действию (аудит удобства 06.12.2026, А5).
 */
export const AUDIT_READ_ACTIONS = ['ticket.viewed_by_staff', 'attachment.downloaded_by_staff', 'solution.text_read', 'call.recording_listened', 'call.transcript_read'] as const satisfies readonly AuditAction[];

/**
 * Наименьшая длина текста в поиске (аудит 23.11.2026, находка P9). Запрос короче совпадает почти со всем и не может
 * идти по триграммному индексу. Номер обращения ищется при любой длине.
 */
export const SEARCH_MIN_CHARS = 3;

/** Достаточно ли текста для поиска: считаются знаки, а не единицы UTF-16. */
export const searchable = (text: string): boolean => [...text.trim()].length >= SEARCH_MIN_CHARS;

export type RateRule = { limit: number; windowSec: number };

/** Версия политики: дата вида 2026-12-01. Она же попадает в учётную запись пользователя. */
export const POLICY_VERSION_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Невидимые знаки в тексте пользователя (проверка на AI-инъекции, решение 0030). Сотрудник должен видеть то же,
 * что получит модель: знаки блока "теги" Юникода модель читает как обычные буквы, а на экране их нет ("ASCII
 * smuggling"). Вырезаются форматирующие знаки, кроме соединителей нулевой ширины (из них состоят эмодзи),
 * дополнительные селекторы вариантов и управляющие знаки, кроме табуляции и переводов строк.
 */
const INVISIBLE_TEXT = /(?![\u200C\u200D])\p{Cf}|[\u{E0100}-\u{E01EF}]|(?![\t\n\r])\p{Cc}/gu;

/** Текст пользователя без невидимых знаков: для обращений, ответов и комментариев до проверки длины. */
export function cleanUserText(value: string): string {
  return (
    value
      .replace(/[\u2028\u2029]/gu, '\n')
      .replace(INVISIBLE_TEXT, '')
      // Соединитель законен по одному между знаками: цепочки из них несут скрытые биты.
      .replace(/[\u200C\u200D]{2,}/gu, (run) => run.charAt(0))
  );
}

/** Соединители и селекторы вариантов: законны в эмодзи, но внутри числа или адреса прячут его от поиска. */
const JOINERS = /[\u200C\u200D\uFE00-\uFE0F]/gu;

/**
 * Пустые знаки, которые Юникод считает буквой или символом (проверка на AI-инъекции, волна 7, S-M4): корейские
 * заполнители U+3164, U+115F, U+1160, U+FFA0, пустой знак Брайля U+2800 и соединитель графем U+034F. На экране
 * их нет, а слово они разрывают: список слов и правило телефона его не находят.
 */
export const BLANK_FILLERS = /[\u3164\u115F\u1160\uFFA0\u2800\u034F]/gu;

/** Текст без невидимых знаков и без соединителей: для текста модели, который ложится в документ (M5, 0057). */
export function stripInvisible(value: string): string {
  return cleanUserText(value).replace(JOINERS, '').replace(BLANK_FILLERS, '');
}

/**
 * Текст для поиска персональных данных (вырезание перед моделью, проверка FR-SOL-04; повторная проверка M5, 0057):
 * без невидимых знаков и соединителей, с формой NFKC там, где она прячет данные (compatNormalize). Цифры других
 * письменностей NFKC не меняет: их приводит asciiDigits, правила поиска считают цифры классом \p{Nd}.
 */
export function scanText(value: string): string {
  return asciiDigits(stripInvisible(compatNormalize(value)));
}

/** Знак, который после NFKC становится цифрой или разделителем адреса и телефона. */
const COMPAT_TARGET = /^[0-9@./:+()-]$/;

/**
 * NFKC по знакам, только где он прячет данные: полноширинные формы (U+FF00-FFEF: "９", "＠", "．", "／", буквы) и
 * знаки, которые NFKC превращает в цифру или разделитель ("①", "﹫", математические цифры). Остальное не трогается:
 * "№", многоточие и лигатуры остаются как есть, примеры текста ошибок для сотрудников не меняются.
 */
export function compatNormalize(value: string): string {
  return value.replace(/[\u0080-\u{10FFFF}]/gu, (char) => {
    const code = char.codePointAt(0)!;
    const normal = char.normalize('NFKC');
    return (code >= 0xff00 && code <= 0xffef) || COMPAT_TARGET.test(normal) ? normal : char;
  });
}

/**
 * Похоже ли совпадение правила телефона на телефон (вырезание перед моделью и проверка FR-SOL-04, общее правило):
 * хватает цифр, а с точкой или косой чертой ещё и от 9 цифр с одним и тем же разделителем между группами. Так даты
 * (25.11.2026, 25.11.2026 10:30, 01.11.2026-30.11.2026) и версии остаются текстом, а 90.123.45.67 нет.
 */
export function phoneLike(match: string, minDigits: number): boolean {
  const digits = match.match(/\p{Nd}/gu)?.length ?? 0;
  if (!/[./]/.test(match)) return digits >= minDigits;
  const separators = new Set(match.match(/(?<=\p{Nd}\)?)[\s./-](?=\(?\p{Nd})/gu) ?? []);
  return digits >= Math.max(9, minDigits) && separators.size === 1;
}

const DECIMAL_DIGIT = /\p{Nd}/u;

/**
 * Цифры любой письменности обычными (٣ и ३ становятся 3). Наборы цифр в Юникоде идут подряд по десять, от нуля до
 * девяти: значение цифры это её место в своём наборе.
 */
export function asciiDigits(value: string): string {
  return value.replace(/\p{Nd}/gu, (digit) => {
    const code = digit.codePointAt(0)!;
    if (code >= 0x30 && code <= 0x39) return digit;
    let offset = 0;
    while (offset < 60 && DECIMAL_DIGIT.test(String.fromCodePoint(code - offset - 1))) offset++;
    return String(offset % 10);
  });
}

/**
 * Виды событий предметной области (FR-AUTO-02; план M8, задача 2). Перечень повторяет ограничение
 * hdc_domain_events_c1. no_activity и ai_handoff пишут следующие задачи вехи и веха M5b.
 */
export const DOMAIN_EVENT_KINDS = [
  'ticket_created',
  'client_replied',
  'staff_replied',
  'status_changed',
  'priority_changed',
  'rated',
  'sla_soon',
  'sla_breached',
  'no_activity',
  'ai_handoff',
  // Передача на вторую линию (веха M8b, задача 9): событие для AI-сотрудника.
  'line_transferred',
  // Запрошен анализ по коду (веха M8c, задача 7): событие для AI-сотрудника.
  'code_analysis_requested',
] as const;
export type DomainEventKind = (typeof DOMAIN_EVENT_KINDS)[number];
