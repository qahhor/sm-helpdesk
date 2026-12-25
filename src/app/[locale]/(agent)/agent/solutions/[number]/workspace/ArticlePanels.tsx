import type { ReactNode } from 'react';
import { PanelTabs } from '@/ui/components/PanelTabs';

// Боковая панель статьи (план HDK3, А3): всё, кроме текста, во вкладках "Проверка", "Свойства", "История", "Связи" и
// "Показатели". Ссылка на якорь внутри вкладки ("К готовности", итог действия, "Показать все" источники) открывает её
// сама, открытая вкладка статьи помнится: перечитанная после действия страница не возвращает сотрудника из "Истории" в
// "Проверку". Поведение общее, компонент PanelTabs (решение 0674).

export const ARTICLE_PANEL_KEYS = ['check', 'properties', 'history', 'links', 'metrics'] as const;
export type ArticlePanelKey = (typeof ARTICLE_PANEL_KEYS)[number];
export type ArticlePanelLabels = Record<ArticlePanelKey | 'label', string>;
export type ArticlePanelContent = Partial<Record<ArticlePanelKey, ReactNode>>;

export function ArticlePanels({ number, labels, content, initial = 'check' }: { number: number; labels: ArticlePanelLabels; content: ArticlePanelContent; initial?: ArticlePanelKey }) {
  const tabs = ARTICLE_PANEL_KEYS.filter((key) => Boolean(content[key])).map((key) => ({ key, label: labels[key], content: content[key] }));
  // Вкладка из адреса (итог действия внутри неё) важнее запомненной.
  return <PanelTabs label={labels.label} tabs={tabs} initial={initial} pinned={initial !== 'check'} memoryKey={`hub:article-tab:${number}`} testId="article-panels" />;
}
