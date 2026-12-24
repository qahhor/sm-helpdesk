'use client';

import { Check, ChevronUp } from 'lucide-react';
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { voteAction } from './actions';

// Кнопка голоса на доске и странице идеи (FR-IDEA-04; план M7, задача 5): отклик сразу, откат и текст ошибки, если
// сервер не принял голос. Число рядом со стрелкой: голоса (или организации в режиме per_org) после ответа сервера.
// Сервер отдаёт счёт выбранного способа (score), а не число голосов (HDI1, Б3). В режиме организаций мгновенный отклик
// число не трогает: второй голос той же организации его не меняет, точное число скажет сервер. Стрелка нарисована
// иконкой (HDI1, Д1). Код маленький: бюджет скриптов телефона (ТЗ 8.9).

export type VoteLabels = { vote: string; count: string; error: string; active: string; closed: string; withdraw: string };

const noSubscribe = () => () => {};
const control = 'flex min-h-control w-24 flex-col items-center justify-center gap-1 rounded-control border px-1 py-2 text-xs font-semibold tabular-nums';

export function VoteButton({
  number,
  voted,
  count,
  perOrg = false,
  disabled,
  labels,
}: {
  number: number;
  voted: boolean;
  count: number;
  /** Режим подсчёта по организациям (решение 3). */
  perOrg?: boolean;
  disabled?: boolean;
  labels: VoteLabels;
}) {
  const [state, setState] = useState({ voted, count });
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const ready = useSyncExternalStore(noSubscribe, () => true, () => false);
  const field = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const handled = useRef(false);
  const restoreFocus = useRef(false);
  const action = disabled ? labels.closed : state.voted ? labels.active : labels.vote;
  const label = `${labels.count.replace('{count}', String(state.count))} ${action}${state.voted && !disabled ? '. ' + labels.withdraw : ''}`;
  const toggle = () => {
    const before = state;
    const next = !state.voted;
    setFailed(false);
    setBusy(true);
    setState({ voted: next, count: perOrg ? state.count : Math.max(0, state.count + (next ? 1 : -1)) });
    voteAction({ number, vote: next })
      .catch(() => ({ error: 'failed' }))
      .then((result) => {
        setBusy(false);
        if ('error' in result) {
          setState(before);
          setFailed(true);
        } else setState({ voted: result.voted, count: result.score });
      });
  };
  // До подключения React флажок сразу показывает выбор. Отправляем только итоговое
  // изменение, один раз, тем же действием с проверкой прав и откатом при отказе.
  useLayoutEffect(() => {
    const input = field.current;
    if (input && !handled.current) {
      handled.current = true;
      restoreFocus.current = document.activeElement === input;
      if (!disabled && input.checked !== input.defaultChecked) toggle();
    }
    if (restoreFocus.current && button.current && !busy) {
      restoreFocus.current = false;
      if (document.activeElement === document.body) button.current.focus({ preventScroll: true });
    }
  });

  const content = (
    <>
      <span className="inline-flex items-center gap-1 text-base">
        {state.voted ? <Check className="size-4" aria-hidden /> : !disabled && <ChevronUp className="size-4" aria-hidden />}
        {state.count}
      </span>{' '}
      {action}
    </>
  );

  if (!ready) {
    return (
      <label className="relative block w-24 shrink-0 self-start">
        <input
          ref={field}
          type="checkbox"
          autoComplete="off"
          aria-label={label}
          defaultChecked={voted}
          disabled={disabled}
          className="peer absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
        />
        <span className={control + ' border-border bg-card-soft text-link peer-checked:border-primary peer-checked:bg-primary peer-checked:text-primary-foreground peer-focus-visible:outline-2 peer-focus-visible:outline-ring peer-disabled:text-secondary-foreground peer-disabled:bg-card-soft'}>
          {content}
        </span>
      </label>
    );
  }
  return (
    <div className="flex w-24 shrink-0 flex-col items-center gap-1">
      <button
        ref={button}
        type="button"
        onClick={toggle}
        disabled={disabled || busy}
        aria-pressed={state.voted}
        aria-busy={busy}
        title={disabled ? labels.closed : state.voted ? labels.withdraw : labels.vote}
        aria-label={label}
        data-testid="vote-button"
        className={`${control} focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-100 ${
          disabled ? 'border-transparent bg-card-soft text-secondary-foreground' : state.voted ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card-soft text-link hover:border-primary hover:bg-selected'
        }`}
      >
        {content}
      </button>
      {failed && (
        <span role="alert" className="text-center text-xs text-destructive-on-bg">
          {labels.error}
        </span>
      )}
    </div>
  );
}
