import type { ReactNode } from 'react';
import { cn } from '@/ui/cn';
import { Card } from './card';
import { SectionTitle } from './typography';

// Карточка блока (план U1, решение 7; решение 0298): заголовок блока по шкале, необязательное действие справа и
// пояснение, ниже содержимое. Заменяет ручные "CardContent pt-6 с h2 внутри" и самодельные карточки
// (аудит 08.12.2026, Н-12). Уровень заголовка по месту на странице: h2 под заголовком страницы, h3 внутри раздела.

export function SectionCard({
  title,
  description,
  action,
  headingLevel = 'h2',
  id,
  className,
  children,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  headingLevel?: 'h2' | 'h3' | 'h4';
  /** Якорь блока: на него ссылается оглавление страницы. */
  id?: string;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <Card id={id} className={cn('flex flex-col gap-4 p-4', className)}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <SectionTitle as={headingLevel}>{title}</SectionTitle>
          {description && <p className="text-sm text-secondary-foreground">{description}</p>}
        </div>
        {action && <div className="flex flex-wrap items-center gap-2">{action}</div>}
      </div>
      {children}
    </Card>
  );
}
