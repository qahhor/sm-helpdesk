// Токен контекста страницы мобильного приложения /{язык}/m/report#ctx=<токен> (FR-WG-08, решение 0189).
//
// Токен ловится до оживления страницы: модуль подключает src/instrumentation-client.ts, который Next.js выполняет
// раньше старта своего маршрутизатора. Иначе токен терялся: маршрутизатор при старте запоминает адрес, а при оживлении
// пишет его в историю, и фрагмент, заданный приложением между этими мгновениями, стирался. Его hashchange приходил,
// когда подписки страницы ещё не было (итоговый прогон W7b). Здесь подписка ставится сразу, токен из события берётся
// из event.newURL, а не из адреса, который к тому времени мог смениться, и фрагмент сразу убирается из адреса и записи
// истории. Токен живёт только в памяти до обмена.

const CTX = /^#ctx=([A-Za-z0-9_.-]{1,8192})$/;
const PAGE = /^\/[a-z]{2}\/m\/report\/?$/;

/** Последний пойманный токен, который страница ещё не взяла. Более ранний непрочитанный токен вытесняется. */
let pending: string | null = null;
/** Токены, уже пойманные в этом документе: тот же токен второй раз не обменивается. */
const seen = new Set<string>();
/** Подписка ожившей страницы: будит обработку нового токена. */
let wake: (() => void) | null = null;
let installed = false;

const onPage = (): boolean => PAGE.test(window.location.pathname);

/** Адрес без фрагмента в адресной строке и записи истории. */
function dropFragment(): void {
  if (window.location.hash) window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}`);
}

function offer(hash: string): void {
  const token = CTX.exec(hash)?.[1];
  if (!token || seen.has(token)) return;
  seen.add(token);
  pending = token;
  wake?.();
}

/**
 * Токен из фрагмента адреса, и адрес сразу без фрагмента. Повторное чтение того же токена (маршрутизатор при оживлении
 * мог вернуть в адрес уже взятый фрагмент) только убирает его снова.
 */
export function readMobileAddress(): void {
  if (!onPage()) return;
  const hash = window.location.hash;
  dropFragment();
  offer(hash);
}

/** Подписка на смену фрагмента и первое чтение адреса. Повторный вызов ничего не делает. */
export function captureMobileContext(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  // Приложение может открыть ту же страницу с новым токеном: смена фрагмента без перезагрузки.
  window.addEventListener('hashchange', (event) => {
    if (!onPage()) return;
    dropFragment();
    offer(new URL(event.newURL).hash);
  });
  readMobileAddress();
}

/** Следующий токен для обмена: последний пойманный. Нет: null. */
export function takeMobileToken(): string | null {
  const token = pending;
  pending = null;
  return token;
}

export const hasMobileToken = (): boolean => pending !== null;

/** Страница ожила: новый токен будит её. Возвращает отписку. */
export function onMobileToken(callback: () => void): () => void {
  wake = callback;
  return () => {
    if (wake === callback) wake = null;
  };
}
