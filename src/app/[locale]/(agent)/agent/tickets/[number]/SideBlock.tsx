import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/ui/cn';
import { SectionTitle } from '@/ui/components/typography';

// Блок внутри раздела правой колонки обращения (план U1, решение 5; решение 0300): заголовок h3 по шкале под
// заголовком раздела h2, блоки разделены линией. Раньше каждый блок был своей карточкой с подписью вида "КЛИЕНТ":
// 13 карточек подряд (аудит 08.12.2026, Н-01). Атрибуты (data-testid, tabIndex) передаются разделу как есть.

export function SideBlock({ title, className, children, ...props }: Omit<ComponentProps<'section'>, 'title'> & { title: ReactNode }) {
  return (
    <section data-side-block="" className={cn('flex flex-col gap-2 border-t border-border pt-4 text-sm first:border-t-0 first:pt-0', className)} {...props}>
      <SectionTitle as="h3" size="sub">
        {title}
      </SectionTitle>
      {children}
    </section>
  );
}

/**
 * Подзаголовок внутри блока правой колонки (HDA2, Д7; решение 0568): h4 одного вида под заголовком блока h3, h5 под ним.
 * Раньше подзаголовки были абзацами и h3 рядом с h4, уровни сбивались (axe heading-order).
 */
export function SideHeading({ as: Tag = 'h4', className, ...props }: ComponentProps<'h4'> & { as?: 'h4' | 'h5' }) {
  return <Tag className={cn('text-sm font-semibold break-words', className)} {...props} />;
}
