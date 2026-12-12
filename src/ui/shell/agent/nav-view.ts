import type { StaffRole } from '@/modules/hdu/pref';
import { groupHref, labelKeyOf, matchPathsOf, menuGroups, type NavRights } from './nav-config';
import type { StaffNavGroup } from './StaffNav';

/**
 * Группы и пункты меню рабочего места с подписями для шапки и меню группы (план U2, шаг U2-3; решение 0382): только
 * доступные роли, из того же описания nav-config.ts, что палитра команд и кнопка "Разделы".
 */
export function staffNavGroups(t: (key: string) => string, role: StaffRole | null, rights: NavRights): StaffNavGroup[] {
  return menuGroups(role, rights).flatMap((group) => {
    const href = groupHref(group.items);
    if (!href) return [];
    return [
      {
        key: group.key,
        label: t(`agent.nav.groups.${group.key}`),
        href,
        items: group.items.map((item) => ({ key: item.key, href: item.href, label: t(labelKeyOf(item)), match: matchPathsOf(item) })),
      },
    ];
  });
}
