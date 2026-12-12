// "Отменить" 8 с у смены статуса обращения (веха U2, шаг U2-4в; решение 0384). Владелец выбрал 12.12 задержку перед
// отправкой: действие уходит на сервер только через 8 с, "Отменить" в это время ничего не отправляет. Уход со страницы
// или "Применить сейчас" отправляет действие сразу, чтобы оно не потерялось. Каждое действие уходит не больше одного раза.

export const UNDO_DELAY_MS = 8_000;

export type DeferredAction = {
  /** Отменить: действие не уйдёт вовсе. */
  cancel: () => void;
  /** Отправить сейчас, если ещё не ушло и не отменено. */
  flush: () => void;
};

export function deferAction(run: () => void, ms = UNDO_DELAY_MS): DeferredAction {
  let settled = false;
  const timer = setTimeout(() => flush(), ms);
  function flush() {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    run();
  }
  return {
    cancel: () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
    },
    flush,
  };
}
