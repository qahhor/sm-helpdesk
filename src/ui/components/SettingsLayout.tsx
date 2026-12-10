import type { ReactNode } from 'react';
import { Link } from '@/i18n/navigation';
import { SectionNav, type SectionNavGroup, type SectionNavItem } from './SectionNav';

export type SettingsSection = SectionNavItem;

/**
 * Образец "Раздел с подразделами" для настроек (раздел 8.11 ТЗ): разделы слева группами, содержимое справа. Построен
 * на SectionNav (решение 0298); группы "Команда", "Обращения", "Каналы", "AI и знания" (план U1, решение 8;
 * решение 0305). current: ключ открытого раздела; пусто на главной настроек. history: ссылка на историю раздела в журнале
 * аудита над содержимым, одна и та же у всех разделов (UX7, Н6).
 */
export function SettingsLayout({
  groups,
  current,
  label,
  menuLabel,
  history,
  children,
}: {
  groups: SectionNavGroup[];
  current: string | null;
  /** Подпись области навигации для программ экранного доступа. */
  label: string;
  /** Текст кнопки выпадающего списка: какой раздел открыт. */
  menuLabel: string;
  /** Ссылка "История изменений": журнал аудита с отбором по разделу (UX7, Н6). Есть только у администратора. */
  history?: { href: string; label: string };
  children: ReactNode;
}) {
  return (
    <SectionNav groups={groups} current={current} label={label} menuLabel={menuLabel}>
      {history && (
        <p className="flex justify-end text-sm">
          <Link href={history.href} className="text-link underline-offset-2 hover:underline">
            {history.label}
          </Link>
        </p>
      )}
      {children}
    </SectionNav>
  );
}
