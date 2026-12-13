import type { TabItem } from '@/ui/components/Tabs';

// Вкладки карточки организации (план U1, шаг U1-6; аудит 08.12.2026, Н-16; решение 0306): "Обращения" по умолчанию,
// "Люди" (участники и приглашения), "Каналы" (вкладка "Все каналы" вехи C7) и "Настройки" (категория, AI, чат, пилот,
// договор, домены почты, лицензия Smartup). "Задачи Smartup" (план INT1-3, решение 0434) только у клиентских организаций.
// Вкладка параметром адреса tab, без новых страниц: права и данные прежние.

export const ORG_TABS = ['tickets', 'people', 'channels', 'smartup', 'settings'] as const;
export type OrgTab = (typeof ORG_TABS)[number];

/** Состав вкладок: у служебной организации "Неопознанные" ленты каналов и задач Smartup нет. */
export function orgTabsFor(kind: string): OrgTab[] {
  return kind === 'service' ? ORG_TABS.filter((tab) => tab !== 'channels' && tab !== 'smartup') : [...ORG_TABS];
}

/** Вкладка из адреса. Прежняя "Сведения" (details) открывает людей; неизвестная или недоступная: "Обращения". */
export function orgTabOf(raw: string | undefined, tabs: readonly OrgTab[]): OrgTab {
  const value = raw === 'details' ? 'people' : raw;
  return tabs.find((tab) => tab === value) ?? 'tickets';
}

export function orgTabHref(orgId: string, tab: OrgTab): string {
  return tab === 'tickets' ? `/agent/organizations/${orgId}` : `/agent/organizations/${orgId}?tab=${tab}`;
}

export function orgTabItems(orgId: string, tabs: readonly OrgTab[], labels: Record<OrgTab, string>): TabItem[] {
  return tabs.map((key) => ({ key, href: orgTabHref(orgId, key), label: labels[key] }));
}
