import { useEffect, useRef } from 'react';
import { cn } from '@/ui/cn';
import type { MentionPerson } from './composer-mentions';

export type MentionOptions = { people: MentionPerson[]; list: string; empty: string; sound: string };

export function MentionPicker({ id, labels, items, active, onPick }: {
  id: string;
  labels: MentionOptions;
  items: (MentionPerson & { sound?: boolean })[];
  active: number;
  onPick: (item: MentionPerson) => void;
}) {
  const selected = useRef<HTMLLIElement>(null);
  useEffect(() => {
    selected.current?.scrollIntoView({ block: 'nearest' });
  }, [active, items]);
  return (
    <div className="relative min-w-0">
      <div className="absolute inset-x-0 bottom-full z-dropdown rounded-control border border-border bg-card p-1 shadow-card">
        <p role="status" className="px-2 py-1 text-xs font-medium text-secondary-foreground">
          {items.length ? `${labels.list} · ${items.length}` : labels.empty}
        </p>
        {items.length > 0 && (
          <ul id={id} role="listbox" aria-label={labels.list} className="max-h-32 overflow-y-auto overscroll-contain tablet:max-h-48">
            {items.map((person, index) => (
              <li
                key={person.userId}
                ref={active === index ? selected : undefined}
                id={`${id}-${index}`}
                role="option"
                aria-selected={active === index}
                // Не отдаём фокус списку. Выбор по клику оставляет возможность прокрутить его пальцем.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onPick(person)}
                className={cn('flex min-h-11 cursor-pointer flex-col justify-center rounded-control px-2 py-1 wrap-anywhere',
                  active === index ? 'bg-selected text-selected-foreground' : 'hover:bg-accent')}
              >
                <span className="text-sm font-semibold">{person.name}</span>
                <span className="text-xs">{person.detail}{person.sound && ` · ${labels.sound}`}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
