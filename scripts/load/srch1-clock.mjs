import { once } from 'node:events';
import { resolve } from 'node:path';
import { Worker } from 'node:worker_threads';

// Опциональные часы для Windows, где setTimeout может опаздывать на 15,6 мс.
// Вне цикла обработки ответов. Время старта и завершения по-прежнему измеряет
// вызывающая сторона. Учитываются и задержки доставки сообщения из рабочего потока.
export async function prepareClock(count, rps) {
  const worker = new Worker(resolve('scripts/load/srch1-tick.mjs'), { workerData: { count, rps }, execArgv: [] });
  const slots = Array.from({ length: count }, () => Promise.withResolvers());
  let completed = 0;
  let stopped = false;
  const fail = error => {
    for (const slot of slots) slot.reject(error);
  };
  // HTTP ждёт слоты по одному и может закончить раньше последнего.
  for (const slot of slots) slot.promise.catch(() => {});
  worker.on('error', fail);
  worker.on('exit', () => {
    if (!stopped && completed !== count) fail(new Error('Поток часов завершился досрочно'));
  });
  await once(worker, 'message');
  worker.on('message', i => {
    slots[i].resolve();
    completed++;
  });
  return {
    start: start => worker.postMessage(start),
    wait: i => slots[i].promise,
    async close() {
      stopped = true;
      await worker.terminate();
    },
  };
}
