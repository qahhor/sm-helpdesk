// Модуль hdr, слой util: чистые функции без обращения к базе (docs/naming.md, раздел 5).

const MARKER = /^(?:[-*•]\s+|\[[ xX]?\]\s*|\d{1,3}[.)]\s+)/;

/** Пункты памятки первой линии (FR-LINE-10): строки текста без маркеров списка и флажков, пустые пропущены. */
export function playbookItems(body: string): string[] {
  return body
    .split(/\r?\n/)
    .map((line) => line.trim().replace(MARKER, '').trim())
    .filter((line) => line.length > 0);
}

/** Роли, которые ведут памятки первой линии (FR-LINE-10, 10.5). */
export const PLAYBOOK_KEEPERS = ['agent_l2', 'care', 'admin'] as const;

/**
 * Ведёт ли сотрудник памятки первой линии: вторая линия, Customer Care, администратор и руководитель линии (ТЗ, роль
 * "Руководитель линии"; план HDR1, Б3, решение 0542). С вехи K4 памятки стали регламентами базы знаний: привязку
 * регламента всё равно проверяет уровень 4 в пространстве статьи (решение 0237).
 */
export function canKeepPlaybooks(staff: { staffRole: string; isLead: boolean }): boolean {
  return staff.isLead || (PLAYBOOK_KEEPERS as readonly string[]).includes(staff.staffRole);
}

/** Ключи объекта по порядку: jsonb из базы хранит ключи в своём порядке, а форма и файл в своём. */
export const stable = (value: unknown): string =>
  JSON.stringify(value, (_key, item: unknown) => (item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item));

// Поиск по "/" нужен и полю ответа в браузере: общие функции лежат в src/lib/templates.ts.
export { filterTemplates, renderTemplate, SHORTCUT_PATTERN, searchTemplates, slashQuery, wrongVariable } from '@/lib/templates';

export { DAY_NAME_MAX, parseHolidays, type ParsedHolidays } from '@/lib/sla-holidays';
