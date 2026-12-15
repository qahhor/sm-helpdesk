'use client';

import { useRouter } from 'next/navigation';
import { useState, useSyncExternalStore, useTransition } from 'react';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Select } from '@/ui/components/select';
import { saveTicketFieldAction } from './field-actions';

// Поле обращения, которое сохраняется само (план U1, решение 5; решение 0300): исполнитель, тип, модуль. Выбор
// уходит действием saveTicketFieldAction, рядом "Сохраняется", "Сохранено" или причина отказа; при отказе поле
// возвращает прежнее значение. Без скриптов это обычная форма с кнопкой "Сохранить" (то же действие модуля через
// status-actions.ts и property-actions.ts): кнопка видна, пока страница не ожила.

const noSubscribe = () => () => {};

export type FieldLabels = { save: string; saving: string; saved: string; errors: Record<string, string> };
export type FieldState = { kind: 'idle' | 'saving' | 'saved' } | { kind: 'error'; message: string };

export function fieldStateText(state: FieldState, labels: FieldLabels): string {
  if (state.kind === 'saving') return labels.saving;
  if (state.kind === 'saved') return labels.saved;
  if (state.kind === 'error') return state.message;
  return '';
}

export const errorText = (code: string, labels: FieldLabels) => labels.errors[code] ?? labels.errors.other ?? code;

export function AutoSaveSelect({
  field,
  name,
  id,
  label,
  number,
  seen,
  value,
  options,
  fallbackAction,
  labels,
}: {
  field: 'assignee' | 'type' | 'module';
  /** Имя поля обычной формы: assigneeId, type, moduleId. */
  name: string;
  id: string;
  label: string;
  number: number;
  /** Версия обращения, которую видит сотрудник (FR-AG-12). */
  seen: string;
  value: string;
  options: { value: string; label: string }[];
  fallbackAction: (form: FormData) => void | Promise<void>;
  labels: FieldLabels;
}) {
  const enhanced = useSyncExternalStore(noSubscribe, () => true, () => false);
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [chosen, setChosen] = useState(value);
  const [saved, setSaved] = useState(value);
  const [state, setState] = useState<FieldState>({ kind: 'idle' });
  // Страница перечитана (своё сохранение, действие коллеги): поле показывает значение с сервера.
  if (saved !== value) {
    setSaved(value);
    setChosen(value);
  }

  const save = (next: string) => {
    const previous = chosen;
    setChosen(next);
    setState({ kind: 'saving' });
    startTransition(async () => {
      const result = await saveTicketFieldAction({ field, number, seen, value: next });
      if (result.ok) {
        setState({ kind: 'saved' });
        router.refresh();
        return;
      }
      setChosen(previous);
      setState({ kind: 'error', message: errorText(result.code, labels) });
      // Обращение изменили другие: страница перечитывается, сотрудник видит свежие значения и решает снова.
      if (result.code === 'changed') router.refresh();
    });
  };

  return (
    <form action={fallbackAction} className="flex flex-col gap-1" data-field={field}>
      <input type="hidden" name="number" value={number} />
      <input type="hidden" name="seen" value={seen} />
      <label htmlFor={id} className="text-xs font-medium text-secondary-foreground">
        {label}
      </label>
      <div className="flex gap-2">
        <Select
          id={id}
          name={name}
          value={chosen}
          aria-describedby={`${id}-state`}
          onChange={(event) => {
            if (enhanced) save(event.target.value);
            else setChosen(event.target.value);
          }}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
        {!enhanced && (
          <SubmitButton variant="secondary">
            {labels.save}
          </SubmitButton>
        )}
      </div>
      <p id={`${id}-state`} role="status" className={state.kind === 'error' ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'} data-field-state={state.kind}>
        {fieldStateText(state, labels)}
      </p>
    </form>
  );
}
