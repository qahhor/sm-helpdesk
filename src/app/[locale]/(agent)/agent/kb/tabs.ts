import type { TabItem } from '@/ui/components/Tabs';

// Вкладки базы знаний (план U1, решение 2; решение 0297, пункт 4; решение 0299): решения не пункт меню, а вид базы
// знаний. Адреса страниц прежние: "Статьи" это /agent/kb, "Решения" это /agent/solutions.
export const KB_TABS = [
  { key: 'articles', href: '/agent/kb' },
  { key: 'solutions', href: '/agent/solutions' },
] as const;

export function kbTabs(t: (key: 'tabs.articles' | 'tabs.solutions') => string): TabItem[] {
  return KB_TABS.map((tab) => ({ key: tab.key, href: tab.href, label: t(`tabs.${tab.key}`) }));
}
