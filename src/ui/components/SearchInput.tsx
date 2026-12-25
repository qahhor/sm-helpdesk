import { Search } from 'lucide-react';
import type { ComponentProps } from 'react';
import { cn } from '@/ui/cn';
import { Input } from './input';

/**
 * Поле поиска со значком (HDC2, У5): единственное место с type="search" для форм экрана. Подпись видна подсказкой в
 * поле и читается программой экранного доступа. live: список обновляется по мере ввода (SearchProvider), для этого у
 * поля есть id, а форма отправляется методом GET на тот же адрес.
 */
export function SearchInput({
  label,
  live = false,
  className,
  inputClassName,
  ...props
}: Omit<ComponentProps<'input'>, 'type'> & { label: string; live?: boolean; inputClassName?: string }) {
  return (
    <div className={cn('relative min-w-0', className)}>
      <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        type="search"
        autoComplete="off"
        maxLength={100}
        aria-label={label}
        placeholder={label}
        data-live-search={live ? '' : undefined}
        className={cn('ps-10', inputClassName)}
        {...props}
      />
    </div>
  );
}
