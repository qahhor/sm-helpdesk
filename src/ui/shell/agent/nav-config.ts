// Группы верхней панели рабочего места (ТЗ, раздел 8.11, таблица групп по этапам).
// Группы видны всегда: привычный порядок у сотрудников не меняется.
// Пункт появляется, когда его веха включена и роль сотрудника в списке пункта (если список задан).
// Подписи: agent.nav.groups.<key> и agent.nav.items.<key>.

import type { StaffRole } from '@/modules/hdu/pref';

export type AgentNavItem = {
  key: string;
  href: string;
  availableFrom: string;
  /** Кому пункт виден. Не задано: всем сотрудникам. Страницы проверяют роль сами (requireStaffActor). */
  roles?: readonly StaffRole[];
  /** Пункт только для управляющего пространством (уровень 5 хотя бы в одном), а не по роли (веха K0, задача 5). */
  kbManager?: boolean;
  /** Пункт только для сотрудника с правом на очередь кандидатов: уровень во "Внутреннем", а не роль (решения 0221, 0224). */
  kbCandidates?: boolean;
  /** Ключ подписи вместо agent.nav.items.<key>. */
  labelKey?: string;
};
export type AgentNavGroup = {
  key: 'work' | 'knowledge' | 'clients' | 'analytics' | 'settings';
  items: readonly AgentNavItem[];
};

export const AGENT_NAV_GROUPS: readonly AgentNavGroup[] = [
  {
    key: 'work',
    items: [
      { key: 'queues', href: '/agent/queues', availableFrom: 'M3' },
      // Онлайн-чат (веха C3, ТЗ 19.14): линии и администратор, кто выходит на линию.
      { key: 'chats', href: '/agent/chats', availableFrom: 'C3', roles: ['agent_l1', 'agent_l2', 'care', 'admin'] },
      // Телефония (веха C6, ТЗ 19.15): звонки АТС, пропущенные и не разобранные.
      { key: 'calls', href: '/agent/calls', availableFrom: 'C6', roles: ['agent_l1', 'agent_l2', 'care', 'admin'] },
    ],
  },
  {
    key: 'knowledge',
    items: [
      { key: 'solutions', href: '/agent/solutions', availableFrom: 'M5' },
      // Список статей базы знаний (веха K1, задача 9; ТЗ 18.11): любой сотрудник, статьи по уровню в пространстве.
      { key: 'kb', href: '/agent/kb', availableFrom: 'K1' },
      // "Мои задачи" базы знаний (веха K2, задача 7; UX-W-10): каждому сотруднику, строки только видимых пространств.
      { key: 'kbTasks', href: '/agent/kb/tasks', availableFrom: 'K2', labelKey: 'agent.kb.tasks.nav' },
      // Кандидаты в решения (веха M5c, решение 29): право на очередь по уровню во "Внутреннем" (волна W15, решение 0224).
      { key: 'candidates', href: '/agent/candidates', availableFrom: 'M5c', kbCandidates: true },
      { key: 'problems', href: '/agent/problems', availableFrom: 'M5c' },
      // Знания из кода (веха M8c, FR-CODE-11): agent_l2, care, admin. Первая линия видит только блок в обращении.
      { key: 'codeKnowledge', href: '/agent/code-knowledge', availableFrom: 'M8c', roles: ['agent_l2', 'care', 'admin'] },
      // Пространства базы знаний (веха K0, задача 5; ТЗ 18.11): уровень "Управляющий" хотя бы в одном пространстве.
      { key: 'kbSpaces', href: '/agent/kb/spaces', availableFrom: 'K0', kbManager: true, labelKey: 'agent.kb.spaces.nav' },
    ],
  },
  {
    key: 'clients',
    items: [
      { key: 'organizations', href: '/agent/organizations', availableFrom: 'M1' },
      { key: 'ideas', href: '/agent/ideas', availableFrom: 'M7' },
      { key: 'announcements', href: '/agent/announcements', availableFrom: 'M5c' },
      { key: 'releases', href: '/agent/releases', availableFrom: 'K6', roles: ['product', 'admin'], labelKey: 'ReleaseEditor.heading' },
    ],
  },
  {
    key: 'analytics',
    items: [
      { key: 'metrics', href: '/agent/metrics', availableFrom: 'M8' },
      { key: 'digests', href: '/agent/digests', availableFrom: 'M8b' },
      { key: 'aiReview', href: '/agent/ai-review', availableFrom: 'M5b' },
    ],
  },
  {
    key: 'settings',
    items: [
      { key: 'all', href: '/agent/settings', availableFrom: 'M1', roles: ['admin'] },
      // Группы проектов в Telegram привязывает сотрудник поддержки (веха C2, CH-24).
      { key: 'telegramGroups', href: '/agent/settings/channels#groups', availableFrom: 'M1', roles: ['care'] },
    ],
  },
];

/** Включённые вехи. Каждая веха, которая приносит раздел рабочего места, добавляет сюда свой код. */
export const ENABLED_MILESTONES: ReadonlySet<string> = new Set(['M0', 'M1', 'M2', 'M3', 'M5', 'M5b', 'M5c', 'M7', 'M8', 'M8b', 'M8c', 'K0', 'K1', 'K2', 'K6', 'C3', 'C6']);

/**
 * Пункты группы, чьи вехи включены и которые доступны роли сотрудника. Без роли (витрина): только общие пункты.
 * kbManager: у сотрудника уровень 5 хотя бы в одном пространстве базы знаний. kbCandidates: право на очередь кандидатов.
 */
export function visibleItems(group: AgentNavGroup, enabled: ReadonlySet<string>, role: StaffRole | null, opts: { kbManager?: boolean; kbCandidates?: boolean } = {}): readonly AgentNavItem[] {
  return group.items.filter(
    (item) =>
      enabled.has(item.availableFrom) &&
      (!item.roles || (role !== null && item.roles.includes(role))) &&
      (!item.kbManager || (role !== null && opts.kbManager === true)) &&
      (!item.kbCandidates || (role !== null && opts.kbCandidates === true)),
  );
}
