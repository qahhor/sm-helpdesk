import type { ReactNode } from 'react';
import { Link } from '@/i18n/navigation';
import { TezMark } from '@/ui/brand/TezMark';
import { cn } from '@/ui/cn';
import { buttonVariants } from './button';
import { SectionTitle } from './typography';

/**
 * Пустой экран: нет обращений, ничего не найдено. Говорит, что делать дальше (ТЗ 8.1 п. 6, 8.5).
 * kind="empty": здесь пока ничего нет, объясняет, что появится, и предлагает действие (action).
 * kind="no-results": по условиям отбора ничего не нашлось; reset даёт ссылку "Сбросить фильтры" (решение 0298).
 * withTez показывает крупного Теза. На экране он один (UX-B-04).
 */
export function EmptyState({
  title,
  text,
  action,
  kind = 'empty',
  reset,
  withTez = false,
  heading = 'h2',
  className,
}: {
  title: string;
  text: string;
  action?: ReactNode;
  kind?: 'empty' | 'no-results';
  /** Адрес списка без отбора и подпись ссылки (common.list.resetFilters). Только для kind="no-results". */
  reset?: { href: string; label: string };
  withTez?: boolean;
  /** Уровень заголовка: h1, когда пустой экран и есть вся страница (не найдено); h3 внутри карточки с заголовком h2. */
  heading?: 'h1' | 'h2' | 'h3';
  className?: string;
}) {
  return (
    <div data-empty={kind} className={cn('flex flex-col items-center gap-3 px-4 py-8 text-center', className)}>
      {withTez && <TezMark size={96} />}
      <SectionTitle as={heading}>{title}</SectionTitle>
      <p className="max-w-prose text-secondary-foreground">{text}</p>
      {kind === 'no-results' && reset && (
        <Link href={reset.href} className={buttonVariants({ variant: 'secondary' })}>
          {reset.label}
        </Link>
      )}
      {action}
    </div>
  );
}
