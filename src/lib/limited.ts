// Параллельные загрузки с пределом (план HDK2, М18 и М19): каждая транзакция занимает соединение пула (по умолчанию
// 10 на процесс), поэтому одна страница не должна забирать его целиком.

/** Запускает задачи не больше max сразу, остальные ждут в очереди. Отказ задачи приходит только её вызывающему. */
export function limited(max: number): <T>(task: () => Promise<T>) => Promise<T> {
  let active = 0;
  const queue: (() => void)[] = [];
  const next = () => {
    active -= 1;
    queue.shift()?.();
  };
  return <T>(task: () => Promise<T>) =>
    new Promise<T>((resolve, reject) => {
      const run = () => {
        active += 1;
        Promise.resolve().then(task).then(resolve, reject).finally(next);
      };
      if (active < max) run();
      else queue.push(run);
    });
}

/** Результаты fn по каждому элементу в исходном порядке, не больше max вызовов сразу. */
export function mapLimited<I, T>(items: readonly I[], max: number, fn: (item: I) => Promise<T>): Promise<T[]> {
  const run = limited(max);
  return Promise.all(items.map((item) => run(() => fn(item))));
}
