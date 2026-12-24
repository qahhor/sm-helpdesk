import { parentPort, workerData } from 'node:worker_threads';

const { count, rps } = workerData;
const sleeper = new Int32Array(new SharedArrayBuffer(4));
parentPort.once('message', start => {
  for (let i = 0; i < count; i++) {
    const due = start + i * 1000 / rps;
    const sleep = due - performance.now() - (process.platform === 'win32' ? 16 : 1);
    if (sleep > 0) Atomics.wait(sleeper, 0, 0, sleep);
    while (performance.now() < due) { /* Последний такт системного таймера. */ }
    parentPort.postMessage(i);
  }
});
parentPort.postMessage('ready');
