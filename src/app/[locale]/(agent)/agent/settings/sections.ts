import 'server-only';
import { getTranslations } from 'next-intl/server';
import { requireStaffActor } from '@/modules/hdu/api';
import type { SectionNavGroup } from '@/ui/components/SectionNav';
import { SECTION_AUDIT_GROUP, type SettingsSectionKey, settingsGroupsFor } from '@/ui/shell/agent/settings-groups';

export type { SettingsSectionKey } from '@/ui/shell/agent/settings-groups';

// Левая колонка "Настроек": группы и разделы из src/ui/shell/agent/settings-groups.ts с подписями на языке страницы (решение 0305). Состав по роли:
// администратор видит все разделы, сотрудник поддержки (care) только "Каналы" (веха C2, решение 0263). Над содержимым
// раздела у администратора ссылка "История изменений" (UX7, Н6).

/** Группы с подписями на языке страницы и подпись выпадающего списка для открытого раздела. */
export async function settingsNav(current: SettingsSectionKey | null) {
  const t = await getTranslations('agent.settings');
  const staff = await requireStaffActor({ roles: ['admin', 'care'] });
  const groups = settingsGroupsFor(staff.actor.staffRole).map((group) => ({
    key: group.key,
    title: t(`groups.${group.key}`),
    items: group.items.map((item) => ({ ...item, label: t(`sections.${item.key}.title`) })),
  })) satisfies SectionNavGroup[];
  const open = groups.flatMap((group) => group.items).find((item) => item.key === current);
  // "История изменений" раздела: журнал аудита с отбором по группе действий раздела. Журнал открывает только
  // администратор, поэтому другим ролям ссылки нет (UX7, решение 5 плана, Н6).
  const auditGroup = current ? SECTION_AUDIT_GROUP[current] : undefined;
  const history = auditGroup && staff.actor.staffRole === 'admin' ? { href: `/agent/settings/audit?group=${auditGroup}`, label: t('history') } : undefined;
  return { groups, current, label: t('sectionsLabel'), menuLabel: open ? t('sectionsMenu', { name: open.label }) : t('title'), history };
}
