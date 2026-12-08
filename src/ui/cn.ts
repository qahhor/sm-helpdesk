import { type ClassValue, clsx } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

// Размеры текста шкалы из слоя 3 src/ui/tokens.css (решение 0298). Без них библиотека считает text-caption цветом
// и убирает его рядом с text-muted-foreground.
const twMerge = extendTailwindMerge({
  extend: { theme: { text: ['page-title', 'section-title', 'subsection-title', 'caption', 'figure'] } },
});

/** Собирает классы и убирает противоречащие: cn('p-2', wide && 'p-4'). */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
