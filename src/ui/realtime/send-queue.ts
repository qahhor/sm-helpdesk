// Очередь отправки сообщения чата (веха C7, поток Д; решение 0277). Владелец 08.12.2026: "если клиент отправит
// сообщение, оно должно прийти на сервер, чтобы операторы потом смогли ответить". Сообщение, которое не ушло из-за
// сбоя связи или портала, остаётся в поле с пометкой "не отправлено", лежит на устройстве (только текст, без файлов)
// и уходит само: при возврате связи, при возврате на вкладку и по таймеру с нарастающей паузой. У сообщения ключ
// клиента, созданный на устройстве: сервер принимает повтор с тем же ключом без второго сообщения. Через 5 минут без
// связи клиенту предлагается отправить текст обычным обращением или письмом. Модуль без React и без браузера:
// хранилище, таймеры, время и сама отправка подставляются (модульный тест tests/unit/chat-send-queue.test.ts).

export type SendStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Неотправленное сообщение: ключ клиента, текст и время первой попытки (мс). */
export type Unsent = { key: string; body: string; since: number };

/**
 * Итог одной попытки. retry: сбой связи, перегрузка или недоступность портала, сообщение ждёт следующей попытки
 * (afterMs: пауза, которую попросил сервер). refused: сервер отказал по существу, повтор не поможет; keep: текст
 * остаётся на устройстве до следующего открытия (истёк вход: после входа сообщение уйдёт).
 */
export type SendOutcome = { kind: 'sent' } | { kind: 'retry'; afterMs: number | null; status?: number } | { kind: 'refused'; status: number; code: string | null; keep: boolean };

export type SenderState = {
  /** idle: ничего не ждёт; sending: попытка идёт; waiting: не отправлено, ждёт следующей попытки. */
  phase: 'idle' | 'sending' | 'waiting';
  unsent: Unsent | null;
  /** Связи нет дольше OFFER_FALLBACK_MS: показать предложение отправить текст обращением или письмом. */
  offer: boolean;
  refused: { status: number; code: string | null } | null;
  /** Код ответа последней неудачной попытки: null - запрос не дошёл, 429 - слишком часто (тогда другой текст). */
  retryStatus: number | null;
  /**
   * У этого сообщения была неудачная попытка (или оно восстановлено с устройства): только тогда видна пометка "не
   * отправлено". Обычная отправка без сбоя пометку не показывает (проверка C7, И1).
   */
  failed: boolean;
  /** Восстановлено с устройства старше STALE_UNSENT_MS: само не уходит, ждёт нажатия "Отправить" (проверка C7, И2). */
  held: boolean;
};

/** Начало ключей на устройстве: "hub:" удаляется при выходе из портала вместе с черновиками (clearDeviceData). */
export const UNSENT_PREFIX = 'hub:unsent:';
/** Через сколько без связи клиенту предлагается обычное обращение или письмо (план C7, поток Д, пункт 1). */
export const OFFER_FALLBACK_MS = 5 * 60_000;
/**
 * Запись на устройстве старше этого срока после открытия страницы сама не уходит: клиент мог уже решить вопрос
 * иначе, текст показывается в поле с кнопкой "Отправить" (проверка C7, И2).
 */
export const STALE_UNSENT_MS = 6 * 60 * 60_000;
/**
 * Паузы между попытками: первые быстро (короткий обрыв сети), дальше раз в 30 секунд. Чаще не нужно: при возврате
 * связи браузер присылает событие online, и попытка идёт сразу.
 */
export const RETRY_DELAYS_MS = [2_000, 5_000, 10_000, 20_000, 30_000] as const;
/** Предел текста сообщения чата на сервере (chatMessageInput): запись длиннее считается испорченной. */
const BODY_MAX = 20_000;

export const retryDelayMs = (attempt: number): number => RETRY_DELAYS_MS[Math.min(Math.max(attempt, 0), RETRY_DELAYS_MS.length - 1)] as number;

export const unsentStorageKey = (scope: string): string => `${UNSENT_PREFIX}${scope}`;

/** Показывать ли пометку "не отправлено": ждёт повтора или повтор идёт после неудачи (проверка C7, И1). */
export const unsentVisible = (state: SenderState): boolean => state.unsent !== null && (state.phase === 'waiting' || (state.phase === 'sending' && state.failed));

export function loadUnsent(store: SendStore | null, scope: string): Unsent | null {
  try {
    const raw = store?.getItem(unsentStorageKey(scope));
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const { key, body, since } = value as Record<string, unknown>;
    if (typeof key !== 'string' || key.length === 0 || key.length > 100) return null;
    if (typeof body !== 'string' || body.trim() === '' || body.length > BODY_MAX) return null;
    if (typeof since !== 'number' || !Number.isFinite(since)) return null;
    return { key, body, since };
  } catch {
    return null;
  }
}

export function saveUnsent(store: SendStore | null, scope: string, value: Unsent): void {
  try {
    store?.setItem(unsentStorageKey(scope), JSON.stringify(value));
  } catch {
    // Нет места или доступа: сообщение ждёт в памяти страницы, текст остаётся в поле.
  }
}

export function clearUnsent(store: SendStore | null, scope: string): void {
  try {
    store?.removeItem(unsentStorageKey(scope));
  } catch {
    // Нет доступа: удалять нечего.
  }
}

/**
 * Итог по коду ответа. null: запрос не дошёл (сеть, портал не отвечает). 408, 425, 429 и 5xx: повтор (прокси перед
 * упавшим порталом отвечает 502-504). Retry-After в секундах удлиняет паузу. Остальные 4xx: отказ.
 */
export function outcomeOf(status: number | null, retryAfter: string | null = null, code: string | null = null): SendOutcome {
  if (status === null) return { kind: 'retry', afterMs: null };
  if (status >= 200 && status < 300) return { kind: 'sent' };
  if (status === 408 || status === 425 || status === 429 || status >= 500) {
    const seconds = retryAfter !== null && /^\d{1,6}$/.test(retryAfter.trim()) ? Number(retryAfter.trim()) : null;
    return { kind: 'retry', afterMs: seconds === null ? null : seconds * 1000, status };
  }
  return { kind: 'refused', status, code, keep: status === 401 };
}

/** Итог по ответу fetch (null: запрос не дошёл). Код отказа берётся из тела problem+json, если он там есть. */
export async function responseOutcome(response: Response | null): Promise<SendOutcome> {
  if (!response) return outcomeOf(null);
  const outcome = outcomeOf(response.status, response.headers.get('retry-after'));
  if (outcome.kind !== 'refused') return outcome;
  const body = (await response.clone().json().catch(() => null)) as { code?: unknown } | null;
  return { ...outcome, code: typeof body?.code === 'string' ? body.code : null };
}

export type SenderDeps = {
  /** Место на устройстве: пользователь и обращение (или "новый чат"), у посетителя сайта его сессия. */
  scope: string;
  store: SendStore | null;
  send(message: { key: string; body: string }): Promise<SendOutcome>;
  onState(state: SenderState): void;
  /** Сообщение принято сервером (в том числе повтор, который сервер узнал по ключу). */
  onSent?(message: { key: string; body: string }): void;
  newKey?(): string;
  now?(): number;
  setTimer?(fn: () => void, ms: number): unknown;
  clearTimer?(handle: unknown): void;
  /** Вкладка видна: скрытая вкладка по таймеру не шлёт, шлёт при возврате на неё (retry). */
  visible?(): boolean;
};

export type Sender = {
  /** Восстановить неотправленное с устройства (после перезагрузки страницы). */
  restore(): void;
  /** Отправить текст. Тот же текст, что ждёт отправки, уходит с прежним ключом; другой текст получает новый ключ. */
  submit(body: string): void;
  /** Попробовать сейчас: связь вернулась, вкладка снова видна или клиент нажал "Повторить". */
  retry(): void;
  /** Текст изменён или стёрт: автоматическая отправка снимается, запись с устройства удаляется. */
  drop(): void;
  /** Клиент нажал "Отправить" у старой записи (held): уходит с прежним ключом, дальше обычная очередь. */
  resume(): void;
  dispose(): void;
  state(): SenderState;
};

const browserVisible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';

export function createSender(deps: SenderDeps): Sender {
  const newKey = deps.newKey ?? (() => crypto.randomUUID());
  const now = deps.now ?? (() => Date.now());
  const setTimer = deps.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = deps.clearTimer ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  const visible = deps.visible ?? browserVisible;

  let state: SenderState = { phase: 'idle', unsent: null, offer: false, refused: null, retryStatus: null, failed: false, held: false };
  let timer: unknown = null;
  let failures = 0;
  // Поколение: ответ попытки, начатой до drop или dispose, состояние уже не меняет.
  let generation = 0;
  let disposed = false;

  const emit = (next: Partial<SenderState>) => {
    state = { ...state, ...next };
    if (!disposed) deps.onState(state);
  };
  const stopTimer = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };
  const schedule = (ms: number) => {
    stopTimer();
    timer = setTimer(() => {
      timer = null;
      if (visible()) attempt();
    }, ms);
  };

  function attempt(): void {
    const unsent = state.unsent;
    if (disposed || !unsent || state.phase === 'sending') return;
    stopTimer();
    const token = generation;
    emit({ phase: 'sending', refused: null });
    const message = { key: unsent.key, body: unsent.body };
    void deps
      .send(message)
      .catch((): SendOutcome => ({ kind: 'retry', afterMs: null }))
      .then((outcome) => {
        if (disposed || token !== generation) return;
        if (outcome.kind === 'sent') {
          failures = 0;
          clearUnsent(deps.store, deps.scope);
          emit({ phase: 'idle', unsent: null, offer: false, refused: null, retryStatus: null, failed: false, held: false });
          deps.onSent?.(message);
          return;
        }
        if (outcome.kind === 'refused') {
          failures = 0;
          if (!outcome.keep) clearUnsent(deps.store, deps.scope);
          emit({ phase: 'idle', unsent: null, offer: false, refused: { status: outcome.status, code: outcome.code }, failed: false, held: false });
          return;
        }
        const delay = Math.max(retryDelayMs(failures), outcome.afterMs ?? 0);
        failures += 1;
        // 429: предел частоты, а не сбой связи; предложение "связи нет 5 минут" было бы неправдой (проверка C7, И4).
        const retryStatus = outcome.status ?? null;
        emit({ phase: 'waiting', offer: retryStatus !== 429 && now() - unsent.since >= OFFER_FALLBACK_MS, retryStatus, failed: true });
        schedule(delay);
      });
  }

  return {
    restore() {
      if (state.unsent || state.phase !== 'idle') return;
      const stored = loadUnsent(deps.store, deps.scope);
      if (!stored) return;
      failures = 0;
      // Старая запись сама не уходит: текст в поле и кнопка "Отправить" (проверка C7, И2).
      if (now() - stored.since >= STALE_UNSENT_MS) {
        emit({ phase: 'waiting', unsent: stored, offer: false, refused: null, failed: true, held: true });
        return;
      }
      emit({ phase: 'waiting', unsent: stored, offer: now() - stored.since >= OFFER_FALLBACK_MS, refused: null, failed: true, held: false });
      schedule(retryDelayMs(0));
    },
    submit(body) {
      if (disposed || state.phase === 'sending' || body.trim() === '') return;
      const unsent = state.unsent && state.unsent.body === body ? state.unsent : { key: newKey(), body, since: now() };
      const same = unsent === state.unsent;
      if (!same) failures = 0;
      // Запись на устройстве до запроса: вкладку закрыли во время отправки, текст не потерян (повтор с тем же
      // ключом сервер узнает, если первая попытка всё же дошла). Старая запись, отправленная кнопкой, считается заново.
      const fresh = state.held && same ? { ...unsent, since: now() } : unsent;
      saveUnsent(deps.store, deps.scope, fresh);
      emit({ unsent: fresh, refused: null, held: false, failed: same && state.failed });
      attempt();
    },
    retry() {
      if (state.phase === 'waiting' && !state.held) attempt();
    },
    resume() {
      if (!state.held || !state.unsent || disposed) return;
      const unsent = { ...state.unsent, since: now() };
      saveUnsent(deps.store, deps.scope, unsent);
      emit({ unsent, held: false });
      attempt();
    },
    drop() {
      generation += 1;
      stopTimer();
      failures = 0;
      clearUnsent(deps.store, deps.scope);
      emit({ phase: 'idle', unsent: null, offer: false, refused: null, retryStatus: null, failed: false, held: false });
    },
    dispose() {
      disposed = true;
      generation += 1;
      stopTimer();
    },
    state: () => state,
  };
}
