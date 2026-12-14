import type { ReactNode } from 'react';
import { cn } from '@/ui/cn';
import type { GroupPosition } from '@/ui/message-groups';

// Переписка обращения пузырями, как на холсте "2 · Кабинет и обращения" (метка Т3; план U2, шаг U2-5к; в виджете с U2-7д): своё сообщение
// справа на подложке выбора, поддержка и коллеги слева карточкой, угол у отправителя скруглён меньше. Подпись (кто и
// когда) над пузырём. Цвет бренда заливкой не берём: в пузыре бывают ссылки на файлы, на зелёном они не читаются.

/**
 * position: место в группе сообщений одного автора (план GAP1, CR-7; решение 0524). Подпись видна у первого и у
 * одиночного, у остальных остаётся для экранного доступа; угол у стыка с предыдущим скруглён меньше, хвост у всех
 * снизу, как раньше. Отступ внутри группы меньше: родитель даёт отрицательный отступ по своему зазору (continued).
 */
export function MessageBubble({ own = false, meta, position = 'single', children }: { own?: boolean; meta: ReactNode; position?: GroupPosition; children: ReactNode }) {
  const continued = position === 'middle' || position === 'last';
  return (
    <article data-bubble={own ? 'own' : 'other'} className={cn('flex max-w-full flex-col gap-1', own ? 'self-end items-end ps-8 tablet:ps-16' : 'self-start pe-8 tablet:pe-16')} data-group={position}>
      <div className={cn('text-sm text-muted-foreground', continued && 'sr-only')}>{meta}</div>
      <div
        className={cn(
          'flex min-w-0 max-w-full flex-col gap-2 rounded-card px-4 py-3',
          own ? 'bg-selected rounded-ee-bubble-tail' : 'bg-card shadow-hairline rounded-es-bubble-tail',
          continued && (own ? 'rounded-se-bubble-tail' : 'rounded-ss-bubble-tail'),
        )}
      >
        {children}
      </div>
    </article>
  );
}

/** Событие обращения (смена статуса, видимости) строкой посередине между линиями. */
export function TimelineEvent({ children }: { children: ReactNode }) {
  return (
    <p
      data-timeline-event=""
      className="flex items-center gap-3 text-center text-sm text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border"
    >
      {children}
    </p>
  );
}
