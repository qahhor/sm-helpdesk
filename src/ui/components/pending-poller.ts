// Общий запасной опрос "готовится" на странице (HDA2, часть Д, М3; решение 0568). Основной путь: фоновый процесс,
// записав сводку или перевод, шлёт сигнал потока обращения, и страница перечитывается по нему. Опрос на случай, если
// потока нет: один таймер на страницу, сколько бы элементов ни ждали, паузы растут 2-4-8 секунд. Скрытая вкладка не
// обновляется и попыток не тратит. Без React: логику проверяет модульный тест.

const DELAYS_MS = [2000, 4000, 8000] as const;

/** Пауза перед попыткой номер attempt (с нуля): 2, 4, 8 секунд, дальше 8. */
export function pendingDelay(attempt: number): number {
  return DELAYS_MS[Math.min(attempt, DELAYS_MS.length - 1)]!;
}

type Timers = { setTimeout: (fn: () => void, ms: number) => number; clearTimeout: (id: number) => void };

export function createPendingPoller(opts: { refresh: () => void; hidden: () => boolean; timers: Timers; limit: number }) {
  let holders = 0;
  let attempt = 0;
  let timer: number | null = null;
  const stop = () => {
    if (timer !== null) opts.timers.clearTimeout(timer);
    timer = null;
  };
  const schedule = () => {
    timer = opts.timers.setTimeout(tick, pendingDelay(attempt));
  };
  function tick() {
    timer = null;
    if (holders === 0) return;
    if (opts.hidden()) return schedule();
    opts.refresh();
    attempt += 1;
    if (attempt < opts.limit) schedule();
  }
  return {
    /** Элемент начал ждать; возвращает функцию "больше не жду". */
    acquire(): () => void {
      holders += 1;
      if (holders === 1) {
        attempt = 0;
        schedule();
      }
      let released = false;
      return () => {
        if (released) return;
        released = true;
        holders -= 1;
        if (holders === 0) stop();
      };
    },
  };
}
