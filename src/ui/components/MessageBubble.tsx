import type { ReactNode } from 'react';
import { cn } from '@/ui/cn';

// Переписка обращения пузырями, как на холсте "2 · Кабинет и обращения" (метка Т3; план U2, шаг U2-5к; в виджете с U2-7д): своё сообщение
// справа на подложке выбора, поддержка и коллеги слева карточкой, угол у отправителя скруглён меньше. Подпись (кто и
// когда) над пузырём. Цвет бренда заливкой не берём: в пузыре бывают ссылки на файлы, на зелёном они не читаются.

export function MessageBubble({ own = false, meta, children }: { own?: boolean; meta: ReactNode; children: ReactNode }) {
  return (
    <article data-bubble={own ? 'own' : 'other'} className={cn('flex max-w-full flex-col gap-1', own ? 'self-end items-end ps-8 tablet:ps-16' : 'self-start pe-8 tablet:pe-16')}>
      <div className="text-sm text-muted-foreground">{meta}</div>
      <div className={cn('flex min-w-0 max-w-full flex-col gap-2 rounded-card px-4 py-3', own ? 'bg-selected rounded-ee-bubble-tail' : 'bg-card shadow-hairline rounded-es-bubble-tail')}>{children}</div>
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
