import type { ReactNode } from 'react';
import { SectionNav, type SectionNavGroup, type SectionNavItem } from './SectionNav';

export type SettingsSection = SectionNavItem;

/**
 * Образец "Раздел с подразделами" для настроек (раздел 8.11 ТЗ): разделы слева группами, содержимое справа. Построен
 * на SectionNav (решение 0298); группы "Команда", "Обращения", "Каналы", "AI и знания" (план U1, решение 8;
 * решение 0305). current: ключ открытого раздела; пусто на главной настроек.
 */
export function SettingsLayout({
  groups,
  current,
  label,
  menuLabel,
  children,
}: {
  groups: SectionNavGroup[];
  current: string | null;
  /** Подпись области навигации для программ экранного доступа. */
  label: string;
  /** Текст кнопки выпадающего списка: какой раздел открыт. */
  menuLabel: string;
  children: ReactNode;
}) {
  return (
    <SectionNav groups={groups} current={current} label={label} menuLabel={menuLabel}>
      {children}
    </SectionNav>
  );
}
