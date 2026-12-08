import type { TabItem } from '@/ui/components/Tabs';

// Вкладки раздела идей (решение 0306; оставлено из U1-4, решение 0303): "Модерация", "Все", "Комментарии" параметром
// tab списка и циклы голосования своей страницей последней вкладкой. Один состав для списка и страницы циклов.

export const IDEA_TABS = ['moderation', 'all', 'comments'] as const;
export type IdeaTab = (typeof IDEA_TABS)[number];

export function ideaTabItems(labels: Record<IdeaTab | 'cycles', string>): TabItem[] {
  return [...IDEA_TABS.map((key) => ({ key, href: `/agent/ideas?tab=${key}`, label: labels[key] })), { key: 'cycles', href: '/agent/ideas/cycles', label: labels.cycles }];
}
