import type { ComponentProps } from 'react';
import { Link } from '@/i18n/navigation';
import { cn } from '@/ui/cn';

// Ссылка текстом (план U1, решение 7; решение 0298): два вида вместо 66 наборов классов (аудит 08.12.2026, Н-12).
// "inline" внутри предложения подчёркнута всегда: её видно не только по цвету (WCAG 1.4.1). "standalone" стоит
// отдельно (под блоком, в строке таблицы) и подчёркивается при наведении. external: адрес вне портала, обычная
// ссылка в новой вкладке без передачи окна.

export type TextLinkVariant = 'inline' | 'standalone';

export const textLinkClass = (variant: TextLinkVariant = 'inline'): string =>
  cn(
    'rounded-control text-link underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring',
    variant === 'inline' ? 'underline' : 'font-medium hover:underline',
  );

export function TextLink({
  href,
  variant = 'inline',
  external = false,
  className,
  ...props
}: Omit<ComponentProps<'a'>, 'href'> & { href: string; variant?: TextLinkVariant; external?: boolean }) {
  if (external) return <a href={href} target="_blank" rel="noopener noreferrer" className={cn(textLinkClass(variant), className)} {...props} />;
  return <Link href={href} className={cn(textLinkClass(variant), className)} {...props} />;
}
