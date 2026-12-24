import { expect, test } from 'vitest';
import { clearDeviceData } from '@/ui/drafts';
import {
  createSender,
  loadUnsent,
  OFFER_FALLBACK_MS,
  outcomeOf,
  retryDelayMs,
  saveUnsent,
  STALE_UNSENT_MS,
  type SendOutcome,
  type SenderState,
  type SendStore,
  unsentStorageKey,
  unsentVisible,
} from '@/ui/realtime/send-queue';

// Веха C7, поток Д (решение 0277): сообщение чата, не ушедшее из-за сбоя связи или портала, остаётся на устройстве
// и уходит само при возврате связи с тем же ключом клиента. Логика очереди без React и без браузера: хранилище,
// таймеры, время и отправка подставляются.

class MemoryStore implements SendStore {
  readonly map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  key(index: number) {
    return [...this.map.keys()][index] ?? null;
  }
  getItem(key: string) {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.map.set(key, value);
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
}

type Call = { key: string; body: string };

/** Очередь с ручными таймерами: каждый вызов send ждёт ответа из списка answers по порядку. */
function harness(answers: (SendOutcome | 'hang')[], opts: { visible?: () => boolean; store?: MemoryStore; keys?: string[] } = {}) {
  const store = opts.store ?? new MemoryStore();
  const calls: Call[] = [];
  const states: SenderState[] = [];
  const sent: Call[] = [];
  const timers: { fn: () => void; ms: number; cleared: boolean }[] = [];
  let now = 1_000_000;
  let keyIndex = 0;
  const keys = opts.keys ?? ['k1', 'k2', 'k3', 'k4'];
  const pending: ((outcome: SendOutcome) => void)[] = [];
  const sender = createSender({
    scope: 'u1:chat-7',
    store,
    send: (message) => {
      calls.push(message);
      const answer = answers.shift() ?? { kind: 'sent' };
      if (answer === 'hang') return new Promise<SendOutcome>((resolve) => pending.push(resolve));
      return Promise.resolve(answer);
    },
    onState: (state) => states.push(state),
    onSent: (message) => sent.push(message),
    newKey: () => keys[keyIndex++] ?? `k${keyIndex}`,
    now: () => now,
    setTimer: (fn, ms) => {
      const timer = { fn, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimer: (handle) => {
      (handle as { cleared: boolean }).cleared = true;
    },
    visible: opts.visible ?? (() => true),
  });
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  /** Срабатывает последний поставленный и не снятый таймер. */
  const fire = async () => {
    const timer = [...timers].reverse().find((t) => !t.cleared);
    if (!timer) throw new Error('нет таймера');
    timer.cleared = true;
    timer.fn();
    await flush();
    return timer.ms;
  };
  const live = () => timers.filter((t) => !t.cleared);
  return { sender, store, calls, states, sent, timers, live, fire, flush, pending, advance: (ms: number) => (now += ms), last: () => states.at(-1) };
}

const FAIL: SendOutcome = { kind: 'retry', afterMs: null };
const OK: SendOutcome = { kind: 'sent' };
const stored = (store: MemoryStore) => loadUnsent(store, 'u1:chat-7');

test('отправилось с первого раза: на устройстве ничего не остаётся, ключ клиента передан серверу', async () => {
  const h = harness([OK]);
  h.sender.submit('Не печатается чек');
  expect(h.last()?.phase).toBe('sending');
  await h.flush();
  expect(h.calls).toEqual([{ key: 'k1', body: 'Не печатается чек' }]);
  expect(h.sent).toEqual([{ key: 'k1', body: 'Не печатается чек' }]);
  expect(h.last()).toMatchObject({ phase: 'idle', unsent: null, offer: false });
  expect(stored(h.store)).toBeNull();
  expect(h.live()).toEqual([]);
});

test('сбой связи: текст и ключ остаются на устройстве, повтор с нарастающей паузой идёт с тем же ключом', async () => {
  const h = harness([FAIL, FAIL, FAIL, OK]);
  h.sender.submit('Вопрос');
  await h.flush();
  expect(h.last()).toMatchObject({ phase: 'waiting', unsent: { key: 'k1', body: 'Вопрос' } });
  expect(stored(h.store)).toMatchObject({ key: 'k1', body: 'Вопрос' });
  const delays = [await h.fire(), await h.fire(), await h.fire()];
  expect(delays).toEqual([retryDelayMs(0), retryDelayMs(1), retryDelayMs(2)]);
  expect(delays[0]).toBeLessThan(delays[1] as number);
  expect(delays[1]).toBeLessThan(delays[2] as number);
  expect(h.calls.map((c) => c.key)).toEqual(['k1', 'k1', 'k1', 'k1']);
  expect(h.sent).toHaveLength(1);
  expect(stored(h.store)).toBeNull();
  expect(h.last()).toMatchObject({ phase: 'idle', unsent: null });
});

test('пауза растёт до предела и дальше не растёт', () => {
  const delays = Array.from({ length: 10 }, (_, i) => retryDelayMs(i));
  for (let i = 1; i < delays.length; i++) expect(delays[i]).toBeGreaterThanOrEqual(delays[i - 1] as number);
  expect(delays.at(-1)).toBe(delays.at(-2));
  expect(delays.at(-1)).toBeLessThanOrEqual(60_000);
});

test('возврат связи (online): отправка сразу, не дожидаясь паузы; вторая отправка не начинается, пока идёт первая', async () => {
  const h = harness([FAIL, 'hang']);
  h.sender.submit('Вопрос');
  await h.flush();
  h.sender.retry();
  h.sender.retry();
  h.sender.submit('Вопрос');
  await h.flush();
  // Пока ответа нет, второй запрос с этим сообщением не уходит: порядок и одно сообщение у оператора.
  expect(h.calls).toHaveLength(2);
  expect(h.last()?.phase).toBe('sending');
  h.pending[0]?.(OK);
  await h.flush();
  expect(h.calls).toHaveLength(2);
  expect(h.sent).toHaveLength(1);
  expect(h.last()?.phase).toBe('idle');
});

test('через 5 минут без связи предлагается обычное обращение или письмо, повторы продолжаются', async () => {
  const h = harness([FAIL, FAIL, FAIL]);
  h.sender.submit('Вопрос');
  await h.flush();
  expect(h.last()?.offer).toBe(false);
  h.advance(OFFER_FALLBACK_MS - 1);
  await h.fire();
  expect(h.last()?.offer).toBe(false);
  h.advance(2);
  await h.fire();
  expect(h.last()).toMatchObject({ phase: 'waiting', offer: true });
  expect(h.live()).toHaveLength(1);
  expect(OFFER_FALLBACK_MS).toBe(5 * 60_000);
});

test('после перезагрузки страницы неотправленное восстанавливается и уходит с прежним ключом', async () => {
  const store = new MemoryStore();
  saveUnsent(store, 'u1:chat-7', { key: 'prev', body: 'Старый текст', since: 1_000_000 - 60_000 });
  const h = harness([OK], { store });
  h.sender.restore();
  expect(h.last()).toMatchObject({ phase: 'waiting', unsent: { key: 'prev', body: 'Старый текст' } });
  h.sender.retry();
  await h.flush();
  expect(h.calls).toEqual([{ key: 'prev', body: 'Старый текст' }]);
  expect(stored(store)).toBeNull();
});

test('скрытая вкладка не шлёт по таймеру, шлёт при возврате на вкладку', async () => {
  let visible = true;
  const h = harness([FAIL, OK], { visible: () => visible });
  h.sender.submit('Вопрос');
  await h.flush();
  visible = false;
  await h.fire();
  expect(h.calls).toHaveLength(1);
  visible = true;
  h.sender.retry();
  await h.flush();
  expect(h.calls).toHaveLength(2);
  expect(h.last()?.phase).toBe('idle');
});

test('отказ сервера по существу (400): повторов нет, запись на устройстве снимается, текст остаётся в поле', async () => {
  const h = harness([{ kind: 'refused', status: 400, code: 'invalid_input', keep: false }]);
  h.sender.submit('Вопрос');
  await h.flush();
  expect(h.last()).toMatchObject({ phase: 'idle', unsent: null, refused: { status: 400, code: 'invalid_input' } });
  expect(stored(h.store)).toBeNull();
  expect(h.live()).toEqual([]);
});

test('после изменения вложений сбрасывается отказ по прежнему набору файлов', async () => {
  const h = harness([{ kind: 'refused', status: 409, code: 'file_unavailable', keep: false }]);
  h.sender.submit('Отчёт');
  await h.flush();
  expect(h.last()?.refused?.code).toBe('file_unavailable');
  h.sender.drop();
  expect(h.last()).toMatchObject({ phase: 'idle', refused: null, retryStatus: null, unsent: null });
  expect(h.live()).toEqual([]);
});

test('истёкший вход (401): повторов нет, но текст на устройстве остаётся до входа', async () => {
  const h = harness([{ kind: 'refused', status: 401, code: null, keep: true }]);
  h.sender.submit('Вопрос');
  await h.flush();
  expect(h.last()?.refused?.status).toBe(401);
  expect(stored(h.store)).toMatchObject({ key: 'k1', body: 'Вопрос' });
  expect(h.live()).toEqual([]);
});

test('повторное нажатие с тем же текстом идёт с тем же ключом, изменённый текст получает новый ключ', async () => {
  const h = harness([FAIL, FAIL, OK]);
  h.sender.submit('Вопрос');
  await h.flush();
  h.sender.submit('Вопрос');
  await h.flush();
  expect(h.calls.map((c) => c.key)).toEqual(['k1', 'k1']);
  h.sender.submit('Вопрос, уточнение');
  await h.flush();
  expect(h.calls.at(-1)).toEqual({ key: 'k2', body: 'Вопрос, уточнение' });
});

test('правка текста снимает автоматическую отправку: запись и таймер удаляются', async () => {
  const h = harness([FAIL]);
  h.sender.submit('Вопрос');
  await h.flush();
  h.sender.drop();
  expect(stored(h.store)).toBeNull();
  expect(h.live()).toEqual([]);
  expect(h.last()).toMatchObject({ phase: 'idle', unsent: null });
});

test('ответ сервера: успех, повтор после сбоя и перегрузки, отказ; Retry-After удлиняет паузу', () => {
  expect(outcomeOf(201)).toEqual({ kind: 'sent' });
  expect(outcomeOf(200)).toEqual({ kind: 'sent' });
  expect(outcomeOf(null)).toEqual({ kind: 'retry', afterMs: null });
  for (const status of [408, 425, 500, 502, 503, 504]) expect(outcomeOf(status).kind, String(status)).toBe('retry');
  expect(outcomeOf(429, '120')).toEqual({ kind: 'retry', afterMs: 120_000, status: 429 });
  expect(outcomeOf(429, 'мусор')).toEqual({ kind: 'retry', afterMs: null, status: 429 });
  expect(outcomeOf(400, null, 'invalid_input')).toEqual({ kind: 'refused', status: 400, code: 'invalid_input', keep: false });
  expect(outcomeOf(401)).toMatchObject({ kind: 'refused', keep: true });
  expect(outcomeOf(404)).toMatchObject({ kind: 'refused', keep: false });
});

test('пауза из Retry-After не короче нарастающей; код последней попытки виден экрану', async () => {
  const h = harness([{ kind: 'retry', afterMs: 90_000, status: 429 }, FAIL, OK]);
  h.sender.submit('Вопрос');
  await h.flush();
  expect(h.last()?.retryStatus).toBe(429);
  expect(await h.fire()).toBe(90_000);
  expect(h.last()?.retryStatus).toBeNull();
});

test('испорченная запись на устройстве не мешает: считается, что неотправленного нет', () => {
  const store = new MemoryStore();
  for (const raw of ['не json', '[]', '{"key":1,"body":"x","since":1}', '{"key":"k","body":"","since":1}', `{"key":"k","body":"${'я'.repeat(20_001)}","since":1}`]) {
    store.setItem(unsentStorageKey('s'), raw);
    expect(loadUnsent(store, 's'), raw.slice(0, 20)).toBeNull();
  }
});

test('выход из портала удаляет неотправленное вместе с черновиками', () => {
  const store = new MemoryStore();
  saveUnsent(store, 'u1:chat-7', { key: 'k', body: 'Вопрос', since: 1 });
  store.setItem('other-app', 'x');
  expect(unsentStorageKey('u1:chat-7').startsWith('hub:')).toBe(true);
  clearDeviceData([store]);
  expect(loadUnsent(store, 'u1:chat-7')).toBeNull();
  expect(store.getItem('other-app')).toBe('x');
});

test('без хранилища (приватный режим) очередь работает в памяти', async () => {
  const sender = createSender({ scope: 's', store: null, send: () => Promise.resolve(FAIL), onState: () => {}, setTimer: () => 0, clearTimer: () => {}, now: () => 0, newKey: () => 'k' });
  sender.submit('Вопрос');
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(sender.state()).toMatchObject({ phase: 'waiting', unsent: { key: 'k', body: 'Вопрос' } });
  sender.dispose();
});

test('обычная отправка без сбоя: пометки "не отправлено" нет ни во время отправки, ни после (проверка C7, И1)', async () => {
  const h = harness(['hang']);
  h.sender.submit('Вопрос');
  expect(h.last()?.phase).toBe('sending');
  expect(h.states.some(unsentVisible)).toBe(false);
  h.pending[0]?.(OK);
  await h.flush();
  expect(h.states.some(unsentVisible)).toBe(false);
});

test('после сбоя пометка видна и во время повторной отправки, пока сообщение не уйдёт (проверка C7, И1)', async () => {
  const h = harness([FAIL, 'hang']);
  h.sender.submit('Вопрос');
  await h.flush();
  expect(h.last()).toMatchObject({ phase: 'waiting', failed: true });
  expect(unsentVisible(h.last() as SenderState)).toBe(true);
  h.sender.retry();
  expect(h.last()).toMatchObject({ phase: 'sending', failed: true });
  expect(unsentVisible(h.last() as SenderState)).toBe(true);
  h.pending[0]?.(OK);
  await h.flush();
  expect(h.last()).toMatchObject({ phase: 'idle', failed: false });
  expect(unsentVisible(h.last() as SenderState)).toBe(false);
  // Следующее сообщение снова без пометки во время отправки.
  h.sender.submit('Другое');
  expect(unsentVisible(h.last() as SenderState)).toBe(false);
});

test('429: предложение "связи нет 5 минут" не показывается, это предел частоты, а не сбой связи (проверка C7, И4)', async () => {
  const busy: SendOutcome = { kind: 'retry', afterMs: null, status: 429 };
  const h = harness([busy, busy, FAIL]);
  h.sender.submit('Вопрос');
  await h.flush();
  h.advance(OFFER_FALLBACK_MS + 1);
  await h.fire();
  expect(h.last()).toMatchObject({ phase: 'waiting', retryStatus: 429, offer: false });
  // Связь пропала по-настоящему: предложение появляется.
  await h.fire();
  expect(h.last()).toMatchObject({ phase: 'waiting', retryStatus: null, offer: true });
});

test('запись на устройстве старше 6 часов сама не уходит: текст в поле и кнопка "Отправить" (проверка C7, И2)', async () => {
  const store = new MemoryStore();
  saveUnsent(store, 'u1:chat-7', { key: 'old', body: 'Вчерашний текст', since: 1_000_000 - STALE_UNSENT_MS - 1 });
  const h = harness([OK], { store });
  h.sender.restore();
  expect(h.last()).toMatchObject({ phase: 'waiting', held: true, offer: false, unsent: { key: 'old', body: 'Вчерашний текст' } });
  expect(unsentVisible(h.last() as SenderState)).toBe(true);
  expect(h.live()).toEqual([]);
  // Ни возврат связи, ни возврат на вкладку старое сообщение не отправляют.
  h.sender.retry();
  await h.flush();
  expect(h.calls).toEqual([]);
  // Клиент нажал "Отправить": уходит с прежним ключом (сервер узнает, если оно всё же дошло тогда).
  h.sender.resume();
  await h.flush();
  expect(h.calls).toEqual([{ key: 'old', body: 'Вчерашний текст' }]);
  expect(h.last()).toMatchObject({ phase: 'idle', held: false, unsent: null });
  expect(STALE_UNSENT_MS).toBe(6 * 60 * 60_000);
});

test('запись моложе 6 часов после перезагрузки уходит сама по таймеру', async () => {
  const store = new MemoryStore();
  saveUnsent(store, 'u1:chat-7', { key: 'fresh', body: 'Текст', since: 1_000_000 - STALE_UNSENT_MS + 60_000 });
  const h = harness([OK], { store });
  h.sender.restore();
  expect(h.last()).toMatchObject({ phase: 'waiting', held: false, failed: true });
  await h.fire();
  expect(h.calls).toEqual([{ key: 'fresh', body: 'Текст' }]);
});

test('переход по ссылке предложения снимает очередь: запись с устройства и таймер удаляются (проверка C7, И2)', async () => {
  const h = harness([FAIL, FAIL]);
  h.sender.submit('Вопрос');
  await h.flush();
  h.advance(OFFER_FALLBACK_MS);
  await h.fire();
  expect(h.last()?.offer).toBe(true);
  h.sender.drop();
  expect(stored(h.store)).toBeNull();
  expect(h.live()).toEqual([]);
  // Следующее открытие страницы ничего само не отправит.
  const next = harness([OK], { store: h.store });
  next.sender.restore();
  expect(next.calls).toEqual([]);
  expect(next.last()).toBeUndefined();
});
