import type { ReactNode } from 'react';
import { cn } from '@/ui/cn';

// Метка статуса. Шесть тонов из Smartup Web и тон "опасность".
// Как ol-pill Smartup Web 11.11.2026 (план U2, шаг U2-1): контур цвета текста и прозрачный фон в обеих темах.
const TONES = {
  gray: 'text-label-gray-fg',
  green: 'text-label-green-fg',
  orange: 'text-label-orange-fg',
  purple: 'text-label-purple-fg',
  blue: 'text-label-blue-fg',
  teal: 'text-label-teal-fg',
  danger: 'text-destructive-on-bg',
} as const;

export type StatusTone = keyof typeof TONES;

/** Статус сообщается текстом, а не только цветом (WCAG 1.4.1). */
export function StatusLabel({ tone, children, className }: { tone: StatusTone; children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center whitespace-nowrap rounded-chip border border-current bg-transparent px-2.5 py-0.5 text-xs font-semibold',
        TONES[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}
