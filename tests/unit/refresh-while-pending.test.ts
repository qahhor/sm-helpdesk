import { expect, test } from 'vitest';
import { createPendingPoller, pendingDelay } from '@/ui/components/pending-poller';

// HDA2, часть Д, М3 (решение 0568): ожидание сводки и перевода перерисовывало всю страницу обращения каждые 3 секунды,
// по таймеру на каждый ждущий элемент. Теперь один таймер на страницу, паузы растут 2-4-8 секунд; основной путь -
// сигнал потока обращения, когда фоновый процесс записал итог.

function fakeClock() {
  let now = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  let next = 1;
  return {
    setTimeout: (fn: () => void, ms: number) => {
      const id = next++;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimeout: (id: number) => void timers.delete(id),
    active: () => timers.size,
    advance(ms: number) {
      const until = now + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].fn();
      }
      now = until;
    },
  };
}

test('паузы растут 2-4-8 секунд и дальше остаются 8', () => {
  expect([0, 1, 2, 3, 10].map(pendingDelay)).toEqual([2000, 4000, 8000, 8000, 8000]);
});

test('два ждущих элемента дают один таймер и одно обновление на шаг; последний ушёл - таймера нет', () => {
  const clock = fakeClock();
  let refreshes = 0;
  const poller = createPendingPoller({ refresh: () => void refreshes++, hidden: () => false, timers: clock, limit: 20 });
  const a = poller.acquire();
  const b = poller.acquire();
  expect(clock.active()).toBe(1);
  clock.advance(2000);
  expect(refreshes).toBe(1);
  clock.advance(4000);
  expect(refreshes).toBe(2);
  clock.advance(8000);
  expect(refreshes).toBe(3);
  a();
  expect(clock.active()).toBe(1);
  b();
  expect(clock.active()).toBe(0);
  clock.advance(60_000);
  expect(refreshes).toBe(3);
});

test('скрытая вкладка не обновляет; после limit попыток опрос останавливается', () => {
  const clock = fakeClock();
  let refreshes = 0;
  let hidden = true;
  const poller = createPendingPoller({ refresh: () => void refreshes++, hidden: () => hidden, timers: clock, limit: 3 });
  poller.acquire();
  clock.advance(14_000);
  expect(refreshes).toBe(0);
  hidden = false;
  clock.advance(120_000);
  expect(refreshes).toBe(3);
  expect(clock.active()).toBe(0);
});
