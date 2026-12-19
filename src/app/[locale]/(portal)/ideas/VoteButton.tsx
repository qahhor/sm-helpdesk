'use client';

import { ChevronUp } from 'lucide-react';
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { voteAction } from './actions';

// Кнопка голоса на доске и странице идеи (FR-IDEA-04; план M7, задача 5): отклик сразу, откат и текст ошибки, если
// сервер не принял голос. Число рядом со стрелкой: голоса (или организации в режиме per_org) после ответа сервера.
// Сервер отдаёт счёт выбранного способа (score), а не число голосов (HDI1, Б3). В режиме организаций мгновенный отклик
// число не трогает: второй голос той же организации его не меняет, точное число скажет сервер. Стрелка нарисована
// иконкой (HDI1, Д1). Код маленький: бюджет скриптов телефона (ТЗ 8.9).

export type VoteLabels = { vote: string; voted: string; count: string; error: string };

const noSubscribe = () => () => {};
const control = 'flex min-h-control min-w-control flex-col items-center justify-center rounded-control border px-2 py-1 font-semibold tabular-nums';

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
  const label = `${state.voted ? labels.voted : labels.vote}. ${labels.count.replace('{count}', String(state.count))}`;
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

  if (!ready) {
    return (
      <label className="relative">
        <input
          ref={field}
          type="checkbox"
          autoComplete="off"
          aria-label={label}
          defaultChecked={voted}
          disabled={disabled}
          className="peer absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
        />
        <span className={control + ' border-border bg-card text-foreground peer-checked:border-primary peer-checked:bg-primary peer-checked:text-primary-foreground peer-focus-visible:outline-2 peer-focus-visible:outline-ring peer-disabled:opacity-60'}>
          <ChevronUp className="size-5 shrink-0" aria-hidden />
          <span>{count}</span>
        </span>
      </label>
    );
  }
  return (
    <div className="flex flex-col items-center gap-1">
      <button
        ref={button}
        type="button"
        onClick={toggle}
        disabled={disabled || busy}
        aria-pressed={state.voted}
        aria-label={label}
        data-testid="vote-button"
        className={`${control} focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-60 ${
          state.voted ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-foreground hover:bg-card-soft'
        }`}
      >
        <ChevronUp className="size-5 shrink-0" aria-hidden />
        <span>{state.count}</span>
      </button>
      {failed && (
        <span role="alert" className="text-center text-xs text-destructive-on-bg">
          {labels.error}
        </span>
      )}
    </div>
  );
}
