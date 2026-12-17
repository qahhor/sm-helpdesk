import type { ReactNode } from 'react';
import { cn } from '@/ui/cn';

// Круг вокруг знака Теза (HDA2, Д6; решение 0568): один компонент вместо трёх кругов числами. Размеры из токенов слоя 3
// src/ui/tokens.css (--spacing-tez-badge*): sm под Теза 24 у ответа справки, md под Теза 32 в полосе подсказки, lg под
// Теза 32 в ожидании "Тез думает". Подложка цвета карточки или выбора. Сам знак только TezMark с inCircle: круг даёт
// охранное поле, знак не меняется (раздел 8.13).

const SIZE = { sm: 'size-tez-badge-sm', md: 'size-tez-badge', lg: 'size-tez-badge-lg' } as const;
const TONE = { card: 'bg-card', selected: 'bg-selected' } as const;

export function TezCircle({
  size = 'md',
  tone = 'card',
  className,
  'aria-hidden': ariaHidden,
  children,
}: {
  size?: keyof typeof SIZE;
  tone?: keyof typeof TONE;
  className?: string;
  'aria-hidden'?: 'true';
  children: ReactNode;
}) {
  return (
    <span data-tez-circle="" className={cn('inline-flex shrink-0 items-center justify-center overflow-hidden rounded-chip', TONE[tone], SIZE[size], className)} aria-hidden={ariaHidden}>
      {children}
    </span>
  );
}
