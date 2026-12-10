'use client';

import { useRouter } from 'next/navigation';
import { useState, useSyncExternalStore, useTransition } from 'react';
import { Button } from '@/ui/components/button';
import { Input } from '@/ui/components/input';
import { Select } from '@/ui/components/select';
import { errorText, type FieldLabels, type FieldState, fieldStateText } from './AutoSaveSelect';
import { saveTicketFieldAction } from './field-actions';
import { SubmitButton } from '@/ui/components/SubmitButton';

// Приоритет обращения (FR-SLA-03, решение 0284; план U1, решение 5; решение 0300). Смена приоритета пересчитывает
// сроки и требует причину, поэтому шаг подтверждения остаётся: выбрал другой приоритет, появились "Причина" и
// "Сменить приоритет" с "Отменой". Неподтверждённый приоритет подтверждается кнопкой без причины. Отказ показывает
// причину и возвращает прежнее значение. Без скриптов это прежняя форма: поле, причина и кнопка видны сразу.

const noSubscribe = () => () => {};

export type PriorityLabels = FieldLabels & { priority: string; reason: string; reasonHint: string; change: string; confirm: string; cancel: string };

export function PriorityField({
  number,
  seen,
  current,
  confirmed,
  options,
  fallbackAction,
  labels,
}: {
  number: number;
  seen: string;
  current: string;
  confirmed: boolean;
  options: { value: string; label: string }[];
  fallbackAction: (form: FormData) => void | Promise<void>;
  labels: PriorityLabels;
}) {
  const enhanced = useSyncExternalStore(noSubscribe, () => true, () => false);
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [chosen, setChosen] = useState(current);
  const [base, setBase] = useState(current);
  const [reason, setReason] = useState('');
  const [state, setState] = useState<FieldState>({ kind: 'idle' });
  if (base !== current) {
    setBase(current);
    setChosen(current);
    setReason('');
  }
  const changed = chosen !== current;
  // Со скриптами шаг подтверждения только когда он нужен; без скриптов форма целиком, как раньше.
  const showReason = !enhanced || changed;
  const showSubmit = !enhanced || changed || !confirmed;
  const submitLabel = enhanced ? (changed ? labels.change : labels.confirm) : confirmed ? labels.change : labels.confirm;

  const submit = () => {
    setState({ kind: 'saving' });
    startTransition(async () => {
      const result = await saveTicketFieldAction({ field: 'priority', number, seen, value: chosen, reason });
      if (result.ok) {
        setState({ kind: 'saved' });
        setReason('');
        router.refresh();
        return;
      }
      setState({ kind: 'error', message: errorText(result.code, labels) });
      // Без причины сотрудник её допишет; при другом отказе поле возвращается к сохранённому приоритету.
      if (result.code !== 'reason_required') {
        setChosen(current);
        setReason('');
      }
      if (result.code === 'changed') router.refresh();
    });
  };

  return (
    <form
      action={fallbackAction}
      className="flex flex-col gap-1"
      data-field="priority"
      onSubmit={(event) => {
        if (!enhanced) return;
        event.preventDefault();
        submit();
      }}
    >
      <input type="hidden" name="number" value={number} />
      <input type="hidden" name="seen" value={seen} />
      <label htmlFor="ctl-priority" className="text-xs font-medium text-secondary-foreground">
        {labels.priority}
      </label>
      <Select
        id="ctl-priority"
        name="priority"
        value={chosen}
        aria-describedby="ctl-priority-state"
        onChange={(event) => {
          setChosen(event.target.value);
          setState({ kind: 'idle' });
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
      {showReason && (
        <>
          <label htmlFor="ctl-reason" className="text-xs font-medium text-secondary-foreground">
            {labels.reason}
          </label>
          {/* Причина нужна при смене приоритета; подтверждение того же приоритета без неё (аудит 06.12.2026, Р-4). */}
          <Input
            id="ctl-reason"
            name="reason"
            maxLength={500}
            required={enhanced && changed}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            aria-describedby="ctl-reason-hint"
          />
          <span id="ctl-reason-hint" className="text-xs text-secondary-foreground">
            {labels.reasonHint}
          </span>
        </>
      )}
      {showSubmit && (
        <div className="flex flex-wrap gap-2">
          <SubmitButton variant="secondary">
            {submitLabel}
          </SubmitButton>
          {enhanced && changed && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setChosen(current);
                setReason('');
                setState({ kind: 'idle' });
              }}
            >
              {labels.cancel}
            </Button>
          )}
        </div>
      )}
      <p id="ctl-priority-state" role="status" className={state.kind === 'error' ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'} data-field-state={state.kind}>
        {fieldStateText(state, labels)}
      </p>
    </form>
  );
}
