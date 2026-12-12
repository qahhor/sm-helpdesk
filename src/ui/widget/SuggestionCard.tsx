'use client';

import { Button } from '@/ui/components/button';
import { fill, type WidgetLabels } from './session';

// "Похоже, это уже решали" в форме виджета: одна карточка (холст "3 · Виджет", метка В2а; макет ТЗ "Новое обращение с
// подсказкой"; план U2, шаг U2-7в). Первое решение крупно с полосой успеха слева, "Открыть решение" и "Не помогло",
// остальные решения строками в той же карточке. Грузится отдельно, когда подсказки пришли: первый экран панели держит
// бюджет скриптов 170 КБ (ТЗ 8.9).

export type Suggestion = { number: number; slug: string; title: string; exact: boolean; orgCount: number | null };

export function SuggestionCard({
  items,
  known,
  labels: l,
  onOpen,
  onNotHelped,
}: {
  items: Suggestion[];
  known: boolean;
  labels: WidgetLabels;
  onOpen: (item: Suggestion) => void;
  onNotHelped: () => void;
}) {
  const [first, ...rest] = items;
  if (!first) return null;
  return (
    <section
      aria-labelledby="widget-suggest-title"
      className="flex flex-col gap-2 rounded-card border-s-4 border-success bg-card p-3 shadow-hairline motion-safe:animate-pop-in"
      data-testid="widget-suggestions"
    >
      <h2 id="widget-suggest-title" className="flex items-center gap-2 text-sm font-semibold text-success">
        <span className="widget-icon widget-icon-check size-4" aria-hidden />
        {known ? l['report.known'] : l['report.similar']}
      </h2>
      <p className="font-semibold break-words text-link">{first.title}</p>
      {first.orgCount !== null && <p className="text-sm text-secondary-foreground">{fill(l['report.orgCount'] ?? '', { count: first.orgCount })}</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="small" onClick={() => onOpen(first)}>
          {l['report.openSolution']}
        </Button>
        <Button variant="secondary" size="small" onClick={onNotHelped}>
          {l['report.notHelped']}
        </Button>
      </div>
      {rest.length > 0 && (
        <ul className="flex flex-col border-t border-border pt-1">
          {rest.map((item) => (
            <li key={item.number}>
              <button
                type="button"
                className="flex min-h-control w-full items-center text-start font-semibold break-words text-link hover:underline"
                onClick={() => onOpen(item)}
              >
                {item.title}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
