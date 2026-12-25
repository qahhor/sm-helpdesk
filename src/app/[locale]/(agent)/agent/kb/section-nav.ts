import 'server-only';
import { getTranslations } from 'next-intl/server';
import { can, type StaffContext } from '@/modules/hdc/api';
import { visibleSections } from '@/modules/hdk/api/kb-list';
import { type KbNavKey, kbNavFor, kbNavGroupOf } from './sections';

// Свойства SectionNav базы знаний с подписями на языке страницы (решение 0305; план HDK3, часть А): пять пунктов и
// вкладки открытого пункта. Уровень берётся из пространств, которые видит сотрудник (база решает по RLS); страница,
// которая уже прочитала пространства, передаёт их сама.

export async function kbSectionNav(staff: StaffContext, current: KbNavKey, spaces?: { level: number }[]) {
  const t = await getTranslations('agent.kb.sectionNav');
  const levels = (spaces ?? (await visibleSections(staff))).map((space) => space.level);
  const nav = kbNavFor(Math.max(0, ...levels), can(staff, 'settings.manage'));
  const open = kbNavGroupOf(current);
  const name = t(`groups.${open}`);
  const tabs = nav.find((group) => group.key === open)?.items ?? [];
  // chips: страницы базы знаний в оболочке с меню группы (план U2, шаг U2-3б; решение 0383).
  return {
    groups: [{ key: 'kb', items: nav.map((group) => ({ key: group.key, href: group.href, label: t(`groups.${group.key}`) })) }],
    current: open as string,
    label: t('label'),
    menuLabel: t('menu', { name }),
    chips: true,
    tabs: { label: name, current, items: tabs.map((item) => ({ ...item, label: t(`items.${item.key}`) })) },
  };
}
