// Меню рабочего места: одно описание для верхней панели, мегаменю и палитры команд (план U1, решения 1-3;
// решение 0297; решение 0299, заменяет состав групп решения 0009).
// Четыре группы в тёмной панели; "Настройки" не группа, а шестерёнка справа для admin и care. Группа и пункт видны,
// только если веха включена и страница открыта сотруднику: роли пункта повторяют проверку роли на странице
// (requireStaffActor), пустых групп нет. Подписи: agent.nav.groups.<key>, agent.nav.items.<key> или labelKey,
// колонки мегаменю agent.nav.columns.<column>.

import type { StaffRole } from '@/modules/hdu/pref';
import { settingsGroupsFor } from './settings-groups';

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
  clientCare?: boolean;
  /** Ключ подписи вместо agent.nav.items.<key>. */
  labelKey?: string;
  /** Колонка мегаменю (agent.nav.columns.<column>). Не задано: одна колонка без заголовка. */
  column?: string;
  /** Другие адреса, которые относятся к пункту: по ним отмечаются текущая группа и пункт. */
  paths?: readonly string[];
  /** Только в палитре команд: раздел открывается изнутри пункта меню, своего пункта у него нет. */
  paletteOnly?: boolean;
  /** Для пункта палитры: подпись пункта меню, внутри которого раздел ("Очереди / Мои"). */
  parentLabelKey?: string;
};
export type AgentNavGroupKey = 'work' | 'knowledge' | 'clients' | 'analytics';
export type AgentNavGroup = { key: AgentNavGroupKey; items: readonly AgentNavItem[] };
export type NavRights = { kbManager?: boolean; kbCandidates?: boolean; clientCare?: boolean };

// sales: линия продаж (EXT1-5, решение 0348): своя очередь, чат, звонки и обращение за клиента.
const LINE_ROLES = ['agent_l1', 'agent_l2', 'care', 'admin', 'sales'] as const;

export const AGENT_NAV_GROUPS: readonly AgentNavGroup[] = [
  {
    key: 'work',
    items: [
      { key: 'queues', href: '/agent/queues', availableFrom: 'M3', column: 'tickets', paths: ['/agent/tickets'] },
      // Виды очереди и "Не открыли обращение": в палитре, как было до U1 (UX-A-02); в меню они внутри очередей.
      { key: 'queueMine', href: '/agent/queues?queue=mine', availableFrom: 'M3', paletteOnly: true, labelKey: 'agent.queues.names.mine', parentLabelKey: 'agent.nav.items.queues' },
      { key: 'queueNew', href: '/agent/queues?queue=new', availableFrom: 'M3', paletteOnly: true, labelKey: 'agent.queues.names.new', parentLabelKey: 'agent.nav.items.queues' },
      { key: 'queueThanks', href: '/agent/queues/thanks', availableFrom: 'M3', paletteOnly: true, labelKey: 'agent.queues.thanks.title', parentLabelKey: 'agent.nav.items.queues' },
      // "Неопознанные" (UX8-б, Р-6): тем же, кому их показывает колонка очередей, то есть любому сотруднику; страница
      // открыта всем сотрудникам (requireStaffActor без ролей), привязывают все, кроме product.
      { key: 'queueUnidentified', href: '/agent/queues/unidentified', availableFrom: 'M3', paletteOnly: true, labelKey: 'agent.queues.unidentified.title', parentLabelKey: 'agent.nav.items.queues' },
      // Обращение за клиента (FR-T-02): те же роли, что на странице.
      { key: 'newTicket', href: '/agent/tickets/new', availableFrom: 'M3', roles: LINE_ROLES, column: 'tickets', labelKey: 'agent.newTicket.title' },
      // Памятки первой линии (веха M3): читают все сотрудники, привязывают l2, care и admin.
      { key: 'playbooks', href: '/agent/playbooks', availableFrom: 'M3', column: 'tickets', labelKey: 'agent.playbooks.title' },
      // Онлайн-чат (веха C3, ТЗ 19.14): линии и администратор, кто выходит на линию.
      { key: 'chats', href: '/agent/chats', availableFrom: 'C3', roles: LINE_ROLES, column: 'channels' },
      // Телефония (веха C6, ТЗ 19.15): звонки АТС, пропущенные и не разобранные.
      { key: 'calls', href: '/agent/calls', availableFrom: 'C6', roles: LINE_ROLES, column: 'channels' },
    ],
  },
  {
    key: 'knowledge',
    items: [
      // База знаний (веха K1, задача 9; ТЗ 18.11): любой сотрудник, статьи по уровню в пространстве. Решения внутри
      // неё вкладкой (решение 0297, пункт 4): страницы /agent/solutions относятся к этому пункту.
      // План HDK3, часть Б: пункт открывает чтение, ведение статей в той же группе адресов.
      { key: 'kb', href: '/agent/kb/read', availableFrom: 'K1', column: 'articles', paths: ['/agent/kb', '/agent/solutions'] },
      { key: 'kbArticles', href: '/agent/kb', availableFrom: 'K1', paletteOnly: true, labelKey: 'agent.kb.sectionNav.items.articles', parentLabelKey: 'agent.nav.items.kb' },
      // Пространства (веха K0, задача 5): ссылкой со страницы базы знаний у управляющего, в меню своего пункта нет.
      { key: 'kbSpaces', href: '/agent/kb/spaces', availableFrom: 'K0', kbManager: true, paletteOnly: true, labelKey: 'agent.kb.spaces.nav', parentLabelKey: 'agent.nav.items.kb' },
      // "Мои задачи" базы знаний (веха K2, задача 7; UX-W-10): каждому сотруднику, строки только видимых пространств.
      { key: 'kbTasks', href: '/agent/kb/tasks', availableFrom: 'K2', column: 'articles', labelKey: 'agent.kb.tasks.nav', paths: ['/agent/kb/comments', '/agent/kb/review'] },
      // Кандидаты в решения (веха M5c, решение 29): право на очередь по уровню во "Внутреннем" (волна W15, решение 0224).
      { key: 'candidates', href: '/agent/candidates', availableFrom: 'M5c', kbCandidates: true, column: 'articles' },
      { key: 'problems', href: '/agent/problems', availableFrom: 'M5c', column: 'product' },
      // Задачи разработки (HDW1, часть Е; решение 0580): читают все сотрудники, статус меняют роли FR-DEV.
      { key: 'devTasks', href: '/agent/dev-tasks', availableFrom: 'M8', column: 'product' },
      // Знания из кода (веха M8c, FR-CODE-11): agent_l2, care, admin. Первая линия видит только блок в обращении.
      { key: 'codeKnowledge', href: '/agent/code-knowledge', availableFrom: 'M8c', roles: ['agent_l2', 'care', 'admin'], column: 'product' },
      // Релизы (веха K6): ведут product и admin; по ТЗ 8.11 это группа "Знания", а не "Клиенты".
      { key: 'releases', href: '/agent/releases', availableFrom: 'K6', roles: ['product', 'admin'], labelKey: 'ReleaseEditor.heading', column: 'product' },
    ],
  },
  {
    key: 'clients',
    items: [
      { key: 'organizations', href: '/agent/organizations', availableFrom: 'M1' },
      { key: 'clientCare', href: '/agent/client-care', availableFrom: 'RET1', roles: ['care', 'admin'], clientCare: true, labelKey: 'agent.clientCare.title' },
      { key: 'ideas', href: '/agent/ideas', availableFrom: 'M7' },
      { key: 'announcements', href: '/agent/announcements', availableFrom: 'M5c' },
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
];

/**
 * Шестерёнка "Настройки" справа в панели. Администратор открывает все настройки; сотрудник поддержки только "Каналы",
 * где привязывает группы проектов в Telegram (веха C2, CH-24; решение 0263). Остальным раздел закрыт (404).
 */
export const AGENT_SETTINGS = {
  availableFrom: 'M1',
  hrefs: { admin: '/agent/settings', care: '/agent/settings/channels?tab=groups' } as Partial<Record<StaffRole, string>>,
  /** Адрес раздела: по нему шестерёнка отмечается текущей. */
  match: '/agent/settings',
} as const;

/** Включённые вехи. Каждая веха, которая приносит раздел рабочего места, добавляет сюда свой код. */
export const ENABLED_MILESTONES: ReadonlySet<string> = new Set(['M0', 'M1', 'M2', 'M3', 'M5', 'M5b', 'M5c', 'M7', 'M8', 'M8b', 'M8c', 'K0', 'K1', 'K2', 'K6', 'C3', 'C6', 'RET1']);

/**
 * Пункт доступен: веха включена и страница открыта сотруднику. Без роли (витрина): только общие пункты.
 * kbManager: у сотрудника уровень 5 хотя бы в одном пространстве базы знаний. kbCandidates: право на очередь кандидатов.
 */
function allowed(item: AgentNavItem, enabled: ReadonlySet<string>, role: StaffRole | null, rights: NavRights): boolean {
  return (
    enabled.has(item.availableFrom) &&
    (!item.roles || (role !== null && item.roles.includes(role))) &&
    (!item.clientCare || rights.clientCare === true) &&
    (!item.kbManager || (role !== null && rights.kbManager === true)) &&
    (!item.kbCandidates || (role !== null && rights.kbCandidates === true))
  );
}

/** Пункты меню группы, доступные сотруднику (без пунктов только палитры). */
export function visibleItems(group: AgentNavGroup, enabled: ReadonlySet<string>, role: StaffRole | null, rights: NavRights = {}): readonly AgentNavItem[] {
  return group.items.filter((item) => !item.paletteOnly && allowed(item, enabled, role, rights));
}

/** Группы панели с доступными пунктами. Группа без пунктов не показывается. */
export function menuGroups(role: StaffRole | null, rights: NavRights = {}, enabled: ReadonlySet<string> = ENABLED_MILESTONES): { key: AgentNavGroupKey; items: readonly AgentNavItem[] }[] {
  return AGENT_NAV_GROUPS.map((group) => ({ key: group.key, items: visibleItems(group, enabled, role, rights) })).filter((group) => group.items.length > 0);
}

/** Колонки мегаменю в порядке пунктов. Пункт без колонки идёт в общую колонку "main" без заголовка. */
export function menuColumns(items: readonly AgentNavItem[]): { key: string; items: AgentNavItem[] }[] {
  const columns = new Map<string, AgentNavItem[]>();
  for (const item of items) {
    const key = item.column ?? 'main';
    columns.set(key, [...(columns.get(key) ?? []), item]);
  }
  return [...columns].map(([key, list]) => ({ key, items: list }));
}

/** Адрес группы в шапке (план U2, шаг U2-3; решение 0382): первый доступный пункт группы. null: пунктов нет. */
export function groupHref(items: readonly AgentNavItem[]): string | null {
  return items[0]?.href ?? null;
}

/** Адрес шестерёнки "Настройки" для роли или null, если раздел роли закрыт. */
export function settingsHref(role: StaffRole | null, enabled: ReadonlySet<string> = ENABLED_MILESTONES): string | null {
  if (role === null || !enabled.has(AGENT_SETTINGS.availableFrom)) return null;
  return AGENT_SETTINGS.hrefs[role] ?? null;
}

/** Ключ подписи пункта. */
export function labelKeyOf(item: AgentNavItem): string {
  return item.labelKey ?? `agent.nav.items.${item.key}`;
}

/** Адреса пункта для отметки текущего: свой адрес без запроса и вложенные разделы. */
export function matchPathsOf(item: AgentNavItem): string[] {
  return [item.href.split(/[?#]/)[0] ?? item.href, ...(item.paths ?? [])];
}

export type PaletteEntry = { key: string; href: string; labelKey: string; group: AgentNavGroupKey | 'settings'; parentLabelKey?: string };

/**
 * Разделы палитры команд (UX-A-02; план U1, решение 3): все пункты меню роли, разделы внутри них (виды очереди,
 * решения, пространства) и настройки. Источник тот же, что у панели, поэтому палитра и меню не расходятся.
 */
export function paletteEntries(role: StaffRole | null, rights: NavRights = {}, enabled: ReadonlySet<string> = ENABLED_MILESTONES): PaletteEntry[] {
  const entries: PaletteEntry[] = AGENT_NAV_GROUPS.flatMap((group) =>
    group.items
      .filter((item) => allowed(item, enabled, role, rights))
      .map((item) => ({ key: item.key, href: item.href, labelKey: labelKeyOf(item), group: group.key, ...(item.parentLabelKey ? { parentLabelKey: item.parentLabelKey } : {}) })),
  );
  const settings = settingsHref(role, enabled);
  if (settings && role) {
    entries.push({ key: 'settings', href: settings, labelKey: 'agent.nav.settings', group: 'settings' });
    // Разделы настроек по названию (план UX3, остаток Н2 аудита удобства; решение 0316): те же, что в левой колонке
    // настроек. Раздел, куда уже ведёт пункт "Настройки" (у care это "Каналы"), второй раз не показывается.
    const home = settings.split('?')[0];
    for (const item of settingsGroupsFor(role).flatMap((group) => group.items))
      if (item.href !== home) entries.push({ key: item.key, href: item.href, labelKey: `agent.settings.sections.${item.key}.title`, group: 'settings', parentLabelKey: 'agent.nav.settings' });
  }
  return entries;
}
