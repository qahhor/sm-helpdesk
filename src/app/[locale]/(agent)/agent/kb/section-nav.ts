import 'server-only';
import { getTranslations } from 'next-intl/server';
import type { StaffContext } from '@/modules/hdc/api';
import { visibleSections } from '@/modules/hdk/api/kb-list';
import type { SectionNavGroup } from '@/ui/components/SectionNav';
import { type KbNavKey, kbNavFor } from './sections';

// Свойства SectionNav базы знаний с подписями на языке страницы (решение 0305). Уровень берётся из пространств,
// которые видит сотрудник (база решает по RLS); страница, которая уже прочитала пространства, передаёт их сама.

export async function kbSectionNav(staff: StaffContext, current: KbNavKey, spaces?: { level: number }[]) {
  const t = await getTranslations('agent.kb.sectionNav');
  const levels = (spaces ?? (await visibleSections(staff))).map((space) => space.level);
  const groups: SectionNavGroup[] = kbNavFor(Math.max(0, ...levels)).map((group) => ({
    key: group.key,
    title: t(`groups.${group.key}`),
    items: group.items.map((item) => ({ ...item, label: t(`items.${item.key}`) })),
  }));
  // chips: страницы базы знаний в оболочке с меню группы (план U2, шаг U2-3б; решение 0353).
  return { groups, current, label: t('label'), menuLabel: t('menu', { name: t(`items.${current}`) }), chips: true };
}
