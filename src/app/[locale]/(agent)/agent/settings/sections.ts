import 'server-only';
import { getTranslations } from 'next-intl/server';
import { requireStaffActor } from '@/modules/hdu/api';
import type { SettingsSection } from '@/ui/components/SettingsLayout';

// Разделы "Настроек". Сроки и рабочее время с вехи M3, уведомления и почта с вехи M4, правила автоматизации, макросы и вебхуки с вехи M8, решения (разрешённые домены ссылок) с вехи M5, AI-помощник с вехи M5b.
const SECTIONS = [
  { key: 'servers', href: '/agent/settings/servers' },
  { key: 'staff', href: '/agent/settings/staff' },
  { key: 'sla', href: '/agent/settings/sla' },
  { key: 'templates', href: '/agent/settings/templates' },
  { key: 'tags', href: '/agent/settings/tags' },
  { key: 'rules', href: '/agent/settings/rules' },
  { key: 'macros', href: '/agent/settings/macros' },
  { key: 'webhooks', href: '/agent/settings/webhooks' },
  { key: 'mail', href: '/agent/settings/mail' },
  // Каналы связи этапа 3 (веха C0, CH-20).
  { key: 'channels', href: '/agent/settings/channels' },
  { key: 'knowledge', href: '/agent/settings/knowledge' },
  // AI-помощник первой линии (план M5b, задача 1).
  { key: 'ai', href: '/agent/settings/ai' },
  // Токены AI-сотрудников для сервера MCP (план M8b, задача 3).
  { key: 'agents', href: '/agent/settings/agents' },
  // Синонимы, словарь узбекского и курирование (план W6, ответ владельца 0070, пункт 4).
  { key: 'search', href: '/agent/settings/search' },
  { key: 'audit', href: '/agent/settings/audit' },
] as const;

export type SettingsSectionKey = (typeof SECTIONS)[number]['key'];

/** Разделы, которые видит сотрудник поддержки (care): только "Каналы" (веха C2, группы проектов). */
const CARE_SECTIONS: ReadonlySet<SettingsSectionKey> = new Set(['channels']);

/** Разделы с подписями на языке страницы и подпись выпадающего списка для открытого раздела. */
export async function settingsNav(current: SettingsSectionKey | null) {
  const t = await getTranslations('agent.settings');
  const staff = await requireStaffActor({ roles: ['admin', 'care'] });
  const visible = staff.actor.staffRole === 'admin' ? SECTIONS : SECTIONS.filter((section) => CARE_SECTIONS.has(section.key));
  const sections: SettingsSection[] = visible.map((section) => ({ ...section, label: t(`sections.${section.key}.title`) }));
  const open = sections.find((section) => section.key === current);
  return { sections, current, label: t('sectionsLabel'), menuLabel: open ? t('sectionsMenu', { name: open.label }) : t('title') };
}
