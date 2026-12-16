import { getTranslations } from 'next-intl/server';
import { Tabs } from '@/ui/components/Tabs';

// Разделы "Знания из кода" (8.12, FR-ADM-15): очередь утверждения, история сканирований, карта модулей. Общий
// компонент вкладок, как у настроек AI (HDA1, часть З, находка Д2): один вид вкладок в модуле.

const TABS = [
  { key: 'queue', href: '/agent/code-knowledge' },
  { key: 'scans', href: '/agent/code-knowledge/scans' },
  { key: 'modules', href: '/agent/code-knowledge/modules' },
] as const;

export async function CodeTabs({ current }: { current: (typeof TABS)[number]['key'] }) {
  const t = await getTranslations('agent.codeKnowledge.tabs');
  return <Tabs label={t('label')} current={current} items={TABS.map((tab) => ({ key: tab.key, href: tab.href, label: t(tab.key) }))} />;
}
