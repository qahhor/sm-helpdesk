import { CloudCheck } from 'lucide-react';
import { cn } from '@/ui/cn';
import type { DraftState } from './composer-field';

// Отметка черновика у кнопок поля ответа (FR-AG-21; план HDT1, К11): "Черновик сохранён" или "Черновик не сохранён".
// Область объявлений стоит и до итога: программа экранного доступа слышит первое изменение.

export function DraftMark({ state, saved, failed }: { state: DraftState; saved: string; failed: string | undefined }) {
  const text = state === 'saved' ? saved : state === 'failed' ? failed : undefined;
  return (
    <span role="status" className={cn('text-xs empty:hidden', state === 'failed' ? 'text-destructive-on-bg' : 'text-secondary-foreground')} data-draft={text ? state : undefined}>
      {state === 'saved' ? (
        <span title={saved}>
          <CloudCheck aria-hidden className="size-4 tablet:hidden" />
          <span className="max-tablet:sr-only">{text}</span>
        </span>
      ) : text}
    </span>
  );
}
