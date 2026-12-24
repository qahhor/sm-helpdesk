import { searchRows } from '@/lib/search';
import type { AuditGroupKey } from '@/modules/hdc/api';

// Разделы "Настроек" группами левой колонки и палитры команд (план U1, решение 8; аудит 08.12.2026, Н-06; решения 0305, 0316): "Команда",
// "Обращения", "Каналы", "AI и знания". Порядок внутри группы: от частого к редкому. Сроки и рабочее время с вехи M3,
// уведомления и почта с вехи M4, правила, макросы и вебхуки с вехи M8, решения (разрешённые домены ссылок) с вехи M5,
// AI-помощник с вехи M5b, токены AI-сотрудников с вехи M8b, поиск с волны W6, каналы связи с вехи C0.

export const SETTINGS_GROUPS = [
  {
    key: 'team',
    items: [
      { key: 'staff', href: '/agent/settings/staff' },
      // HRM Verifix (план INT1, шаг INT1-6, решение 0436).
      { key: 'hrm', href: '/agent/settings/hrm' },
      { key: 'audit', href: '/agent/settings/audit' },
    ],
  },
  {
    key: 'tickets',
    items: [
      { key: 'sla', href: '/agent/settings/sla' },
      { key: 'tags', href: '/agent/settings/tags' },
      { key: 'templates', href: '/agent/settings/templates' },
      { key: 'macros', href: '/agent/settings/macros' },
      { key: 'rules', href: '/agent/settings/rules' },
      // Справочник модулей продукта (план HDR2, 0.1).
      { key: 'modules', href: '/agent/settings/modules' },
    ],
  },
  {
    key: 'channels',
    items: [
      { key: 'channels', href: '/agent/settings/channels' },
      { key: 'mail', href: '/agent/settings/mail' },
      { key: 'servers', href: '/agent/settings/servers' },
      { key: 'webhooks', href: '/agent/settings/webhooks' },
    ],
  },
  {
    key: 'ai',
    items: [
      { key: 'ai', href: '/agent/settings/ai' },
      { key: 'agents', href: '/agent/settings/agents' },
      { key: 'search', href: '/agent/settings/search' },
      { key: 'knowledge', href: '/agent/settings/knowledge' },
    ],
  },
  {
    // Портал целиком (план HDC2, 1.2 и 1.5; решение 0658).
    key: 'portal',
    items: [
      { key: 'functions', href: '/agent/settings/functions' },
      { key: 'system', href: '/agent/settings/system' },
    ],
  },
] as const;

export type SettingsGroupKey = (typeof SETTINGS_GROUPS)[number]['key'];
export type SettingsSectionKey = (typeof SETTINGS_GROUPS)[number]['items'][number]['key'];

/**
 * Группа журнала аудита для ссылки "История изменений" в разделе (UX7, решение 5 плана, Н6): журнал открывается с
 * отбором по этой группе действий. У самого журнала ссылки нет.
 */
export const SECTION_AUDIT_GROUP: Readonly<Partial<Record<SettingsSectionKey, AuditGroupKey>>> = {
  functions: 'settings',
  system: 'settings',
  staff: 'people',
  hrm: 'people',
  sla: 'settings',
  tags: 'automation',
  templates: 'automation',
  macros: 'automation',
  rules: 'automation',
  modules: 'settings',
  channels: 'settings',
  mail: 'settings',
  servers: 'settings',
  webhooks: 'automation',
  ai: 'settings',
  agents: 'agents',
  search: 'knowledge',
  knowledge: 'knowledge',
};

/** Разделы, которые видит сотрудник поддержки (care): только "Каналы" (веха C2, группы проектов; решение 0263). */
const CARE_SECTIONS: ReadonlySet<SettingsSectionKey> = new Set(['channels']);

/** Группы и разделы, которые видит роль: администратор все, care только "Каналы", остальные ничего. Пустых групп нет. */
export function settingsGroupsFor(role: string): { key: SettingsGroupKey; items: { key: SettingsSectionKey; href: string }[] }[] {
  const visible = (key: SettingsSectionKey) => role === 'admin' || (role === 'care' && CARE_SECTIONS.has(key));
  return SETTINGS_GROUPS.map((group) => ({ key: group.key, items: group.items.filter((item) => visible(item.key)).map((item) => ({ ...item })) })).filter(
    (group) => group.items.length > 0,
  );
}

/** Поиск в доступных разделах. Начало названия важнее совпадения внутри описания. */
export function searchSettings<T extends { label: string; text: string }>(items: T[], query: string): T[] {
  // Свёртка повторов превращает длинную цепочку одной буквы в односимвольный запрос.
  const profile = /(\p{L})\1{2,}/iu.test(query) ? 'literal' : 'text';
  return searchRows(items, query, (item) => item.label + ' ' + item.text, profile);
}
