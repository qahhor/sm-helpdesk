import { dayNumber } from '@/i18n/format';
import type { StaffActor } from '@/db/with-actor';
import { TIME_ZONE } from '@/i18n/locales';
import { firstParam } from '@/lib/search-params';
import { AUDIT_RETENTION_YEARS } from '@/modules/hdc/api';
import { liveTicketId } from '@/modules/hdt/api/live';

// Отборы журнала аудита из адреса страницы: одни и те же для экрана и выгрузки (аудит удобства 06.12.2026, А3, А6).

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TICKET_NUMBER = /^(?:SUP-)?\d{1,12}$/i;

export type AuditFilters = { from: string; to: string; group: string; action: string; type: string; actor: string; source: string; org: string; object: string; reads: boolean };

/** Дата из поля формы как начало или конец дня в часовом поясе портала. */
function dayBoundary(date: string | undefined, end: boolean): string | undefined {
  if (!date || !DATE.test(date)) return undefined;
  const zone = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, timeZoneName: 'longOffset' })
    .formatToParts(new Date(`${date}T12:00:00Z`))
    .find((part) => part.type === 'timeZoneName')?.value;
  const offset = zone && zone !== 'GMT' ? zone.replace('GMT', '') : 'Z';
  return `${date}T${end ? '23:59:59.999' : '00:00:00'}${offset}`;
}

/** Дата семь дней назад для поля "С": так видно, какой период показан по умолчанию. */
function weekAgo(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(new Date(Date.now() - 7 * 86400e3));
}

/**
 * Начало истории объекта для ссылки "все записи объекта" (план HDC1, шаг 4; разбор hdc И2): та же дата
 * AUDIT_RETENTION_YEARS лет назад в часовом поясе портала. Старше записей в журнале нет: их удаляет ночная очистка.
 */
export function objectHistoryFrom(now: Date = new Date()): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(now);
  const date = new Date(`${today}T12:00:00Z`);
  date.setUTCFullYear(date.getUTCFullYear() - AUDIT_RETENTION_YEARS);
  return date.toISOString().slice(0, 10);
}

export function readAuditFilters(query: Record<string, string | string[] | undefined>): AuditFilters {
  const author = firstParam(query.author);
  const selected = author?.startsWith('id:');
  return {
    // Пустое или очищенное поле "С" показывает подставленную дату, а не пустоту (план HDC1, шаг 6; И3).
    from: firstParam(query.from)?.trim() || weekAgo(),
    to: firstParam(query.to) ?? '',
    // Группа действий: история раздела настроек (UX7, Н6). Неизвестную группу отклонит схема модуля журнала.
    group: firstParam(query.group) ?? '',
    action: firstParam(query.action) ?? '',
    type: firstParam(query.type) ?? '',
    actor: author === undefined ? firstParam(query.actor) ?? '' : selected ? author.slice(3) : '',
    source: author === undefined ? firstParam(query.source) ?? '' : selected ? '' : author,
    org: firstParam(query.org) ?? '',
    object: (firstParam(query.object) ?? '').trim().slice(0, 200),
    reads: firstParam(query.reads) === 'show',
  };
}

/** Ошибка периода для сообщения у полей (план HDC1, шаг 6; И3): "С" позже "По". Даты в виде ГГГГ-ММ-ДД сравниваются строкой. */
export function auditPeriodError(filters: AuditFilters): 'from_after_to' | 'invalid' | null {
  for (const value of [filters.from, filters.to]) {
    if (!value) continue;
    if (!DATE.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) return 'invalid';
  }
  return filters.to && filters.from > filters.to ? 'from_after_to' : null;
}

/**
 * Ввод для listAudit и exportAudit. Объект: номер обращения (SUP-1234 или 1234) переводится в идентификатор
 * обращения запросом от актора (RLS), остальное идёт как есть. Номер, которого нет, даёт отбор без совпадений.
 */
export async function auditInput(actor: StaffActor, filters: AuditFilters): Promise<Record<string, string | undefined>> {
  let objectId: string | undefined = filters.object || undefined;
  if (objectId && TICKET_NUMBER.test(objectId)) objectId = (await liveTicketId(actor, objectId)) ?? `missing:${objectId}`;
  return {
    from: dayBoundary(filters.from, false),
    to: dayBoundary(filters.to, true),
    group: filters.group || undefined,
    action: filters.action || undefined,
    objectType: filters.type || undefined,
    actorId: filters.actor || undefined,
    actorType: filters.source || undefined,
    orgId: filters.org || undefined,
    objectId,
    reads: filters.reads ? 'show' : undefined,
  };
}

export const AUDIT_PATH = '/agent/settings/audit';

export function periodDays(days: number, now: Date) {
  const end = dayNumber(now, TIME_ZONE);
  const iso = (day: number) => new Date(day * 86400000).toISOString().slice(0, 10);
  return { from: iso(end - days + 1), to: iso(end) };
}

export type HrefWith = (changes: Record<string, string | undefined>, path?: string) => string;
export function linksFor(filters: AuditFilters): HrefWith {
  return (changes, path = AUDIT_PATH) => {
    const params = new URLSearchParams();
    const current = { ...filters, reads: filters.reads ? 'show' : '' };
    for (const [key, value] of Object.entries({ ...current, ...changes })) if (value) params.set(key, value);
    return path + '?' + params.toString();
  };
}

/** Переход из узкой выборки к истории объекта за весь срок хранения со всеми авторами. */
export function historyHref(object: string): string {
  return AUDIT_PATH + '?' + new URLSearchParams({ from: objectHistoryFrom(), object, reads: 'show' });
}
