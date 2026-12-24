'use client';

import { cn } from '@/ui/cn';
import { StatusLabel } from '@/ui/components/StatusLabel';

// Список шаблонов под полем ответа (FR-AG-06, UX-A-05): открывается знаком "/", фильтруется набранным кодом,
// стрелки выбирают, Enter вставляет, Esc закрывает. Клавиши обрабатывает поле ответа, список только показывает.

export type PickerTemplate = { shortcut: string; title: string; text: string; fallback: boolean; isEnabled: true };

export function TemplatePicker({
  id,
  items,
  active,
  label,
  empty,
  untranslated,
  onPick,
}: {
  id: string;
  items: PickerTemplate[];
  active: number;
  label: string;
  empty: string;
  /** Отметка у шаблона без перевода на язык обращения: вставится русский текст. */
  untranslated: string;
  onPick: (template: PickerTemplate) => void;
}) {
  return (
    <div className="rounded-control border border-border bg-card p-1">
      {items.length === 0 ? (
        // Пустой результат объявляется программе экранного доступа (план HDR1, В).
        <p role="status" className="px-2 py-1 text-sm text-muted-foreground">
          {empty}
        </p>
      ) : (
        <ul id={id} role="listbox" aria-label={label} className="flex max-h-64 flex-col overflow-y-auto">
          {items.map((template, index) => (
            <li
              key={template.shortcut}
              id={`${id}-${template.shortcut}`}
              role="option"
              aria-selected={index === active}
              // До потери фокуса полем: иначе поле закроет список раньше нажатия.
              onMouseDown={(event) => {
                event.preventDefault();
                onPick(template);
              }}
              className={cn('flex cursor-pointer flex-col rounded-control px-2 py-1 text-sm', index === active && 'bg-accent')}
            >
              <span className="flex min-w-0 flex-wrap items-center gap-x-1">
                <code className="font-semibold">/{template.shortcut}</code> {template.title}
                {template.fallback && <StatusLabel tone="orange">{untranslated}</StatusLabel>}
              </span>
              <span className="truncate text-xs text-muted-foreground">{template.text}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
