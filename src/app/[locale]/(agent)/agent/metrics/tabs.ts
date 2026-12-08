import type { TabItem } from '@/ui/components/Tabs';

// Вкладки показателей (план M9, задача 3): "Все показатели" и "Пилот" с тем же периодом в адресе. Вкладку пилота
// видят только те, кому её показывает страница; без неё вкладка одна и полоса не показывается (Tabs).
export function metricsTabs(query: string, t: (key: 'metrics.tabs.all' | 'metrics.tabs.pilot') => string, showPilot: boolean): TabItem[] {
  const suffix = query ? `?${query}` : '';
  return [
    { key: 'all', href: `/agent/metrics${suffix}`, label: t('metrics.tabs.all') },
    ...(showPilot ? [{ key: 'pilot', href: `/agent/metrics/pilot${suffix}`, label: t('metrics.tabs.pilot') }] : []),
  ];
}
