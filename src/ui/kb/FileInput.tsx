import type { ComponentProps } from 'react';
import { cn } from '@/ui/cn';

/** Выбор файла видом кнопки портала (план HDK3, Ж3; HDK2 Д23). Подпись кнопки даёт браузер, пределы файла пишет подсказка рядом. */
export function FileInput({ className, ...props }: Omit<ComponentProps<'input'>, 'type'>) {
  return (
    <input
      type="file"
      className={cn(
        'block w-full rounded-control text-sm text-secondary-foreground focus-ring',
        'file:me-3 file:h-control file:cursor-pointer file:rounded-control file:border file:border-solid file:border-input file:bg-card file:px-4 file:text-sm file:font-semibold file:text-foreground hover:file:bg-card-soft',
        className,
      )}
      {...props}
    />
  );
}
