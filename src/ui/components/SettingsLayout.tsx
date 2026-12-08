import type { ReactNode } from 'react';
import { SectionNav, type SectionNavItem } from './SectionNav';

export type SettingsSection = SectionNavItem;

/**
 * Образец "Настройки" (раздел 8.11 ТЗ): разделы слева, содержимое справа. Построен на SectionNav (решение 0298):
 * пока разделы настроек одним списком, это одна группа без заголовка. Группы настроек (решение 8 плана U1)
 * появятся в шаге U1-5. current: ключ открытого раздела; пусто на общей странице настроек.
 */
export function SettingsLayout({
  sections,
  current,
  label,
  menuLabel,
  children,
}: {
  sections: SettingsSection[];
  current: string | null;
  /** Подпись области навигации для программ экранного доступа. */
  label: string;
  /** Текст кнопки выпадающего списка: какой раздел открыт. */
  menuLabel: string;
  children: ReactNode;
}) {
  return (
    <SectionNav groups={[{ key: 'settings', items: sections }]} current={current} label={label} menuLabel={menuLabel}>
      {children}
    </SectionNav>
  );
}
