import { expect, test } from 'vitest';
import { createPoolWatch, type WatchedPool } from '@/db/pool-watch';

// Замер ожидания пула соединений (план AU2, И4-3; аудит 16.12.2026, P2): процесс раз в секунду смотрит, сколько
// запросов ждут соединения, и раз в минуту пишет в журнал пик, если кто-то ждал. Числа, без текста запросов.

function fakePool(name: string, max: number) {
  const state = { totalCount: 0, idleCount: 0, waitingCount: 0 };
  const watched: WatchedPool = { name, max, stats: () => state };
  return { state, watched };
}

test('без ожидания журнал молчит, с ожиданием пишет пик за минуту по каждому пулу и сбрасывает его', () => {
  const app = fakePool('app', 10);
  const auth = fakePool('auth', 4);
  const lines: { event: string; fields: Record<string, unknown> }[] = [];
  const watch = createPoolWatch(() => [app.watched, auth.watched], (event, fields) => lines.push({ event, fields }));

  app.state.totalCount = 3;
  watch.sample();
  expect(watch.flush()).toEqual([]);
  expect(lines).toEqual([]);

  app.state.totalCount = 10;
  app.state.idleCount = 0;
  app.state.waitingCount = 2;
  watch.sample();
  app.state.waitingCount = 5;
  watch.sample();
  app.state.waitingCount = 0;
  watch.sample();
  expect(watch.flush()).toEqual(['app']);
  expect(lines).toEqual([{ event: 'db.pool_wait', fields: { pool: 'app', max: 10, peakWaiting: 5, peakBusy: 10, busySamples: 3, samples: 3 } }]);

  // Пик сброшен: следующая минута без ожидания журнал не пишет.
  watch.sample();
  expect(watch.flush()).toEqual([]);
  expect(lines).toHaveLength(1);
});

test('пул, который ещё не создан, пропускается', () => {
  const lines: string[] = [];
  const watch = createPoolWatch(() => [null], (event) => lines.push(event));
  watch.sample();
  expect(watch.flush()).toEqual([]);
  expect(lines).toEqual([]);
});
