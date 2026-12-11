import type { ReactNode } from 'react';
import { Link } from '@/i18n/navigation';
import type { TezPose } from '@/ui/brand/tez-assets';
import { TezMark } from '@/ui/brand/TezMark';
import { cn } from '@/ui/cn';
import { buttonVariants } from './button';
import { SectionTitle } from './typography';

/**
 * Пустой экран: нет обращений, ничего не найдено. Говорит, что делать дальше (ТЗ 8.1 п. 6, 8.5).
 * kind="empty": здесь пока ничего нет, объясняет, что появится, и предлагает действие (action).
 * kind="no-results": по условиям отбора ничего не нашлось; reset даёт ссылку "Сбросить фильтры" (решение 0298).
 * withTez показывает крупного Теза. На экране он один (UX-B-04). tezPose: поза под смысл экрана, например "крылья сложены"
 * у пустого экрана и пустого поиска (ТЗ 8.13; план KB1, решение 3).
 * size="compact": пустой список внутри карточки или раздела (аудит удобства 06.12.2026, Р-11; план UX8, решение 8):
 * только текст без заголовка и без отступов пустого экрана, по началу строки. Заголовок необязателен.
 */
export function EmptyState({
  title,
  text,
  action,
  kind = 'empty',
  reset,
  withTez = false,
  tezPose,
  heading = 'h2',
  size = 'default',
  className,
}: {
  /** Обязателен в обычном виде; в компактном его обычно нет. */
  title?: string;
  text: string;
  action?: ReactNode;
  kind?: 'empty' | 'no-results';
  /** Адрес списка без отбора и подпись ссылки (common.list.resetFilters). Только для kind="no-results". */
  reset?: { href: string; label: string };
  withTez?: boolean;
  tezPose?: TezPose;
  /** Уровень заголовка: h1, когда пустой экран и есть вся страница (не найдено); h3 внутри карточки с заголовком h2. */
  heading?: 'h1' | 'h2' | 'h3';
  size?: 'default' | 'compact';
  className?: string;
}) {
  if (size === 'compact')
    return (
      <div data-empty={kind} data-size="compact" className={cn('flex flex-col items-start gap-2', className)}>
        {title && <p className="font-medium">{title}</p>}
        <p className="max-w-prose text-sm text-secondary-foreground">{text}</p>
        {kind === 'no-results' && reset && (
          <Link href={reset.href} className={buttonVariants({ variant: 'secondary', size: 'small' })}>
            {reset.label}
          </Link>
        )}
        {action}
      </div>
    );
  return (
    <div data-empty={kind} className={cn('flex flex-col items-center gap-3 px-4 py-8 text-center', className)}>
      {withTez && <TezMark size={96} {...(tezPose ? { pose: tezPose } : {})} />}
      {title && <SectionTitle as={heading}>{title}</SectionTitle>}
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
