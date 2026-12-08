// Состояние "нет сети" в кабинете клиента (ТЗ 8.5: сохранить введённый текст и предложить повторить; план U1,
// решение 10; решение 0306). Чистые помощники без React: их проверяет модульный тест, компонент OfflineNotice только
// подключает их к окну браузера.

type Events = Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;

/** Подписка на смену связи: события online и offline окна. Возвращает отписку (useSyncExternalStore). */
export function subscribeConnection(target: Events, onChange: () => void): () => void {
  target.addEventListener('online', onChange);
  target.addEventListener('offline', onChange);
  return () => {
    target.removeEventListener('online', onChange);
    target.removeEventListener('offline', onChange);
  };
}

/**
 * Без связи форма не уходит: отправка остановлена до React и до браузера (перехват на окне в фазе захвата), поэтому
 * страница не меняется на ошибку браузера или сервера, и введённый текст остаётся в полях. onHeld сообщает баннеру,
 * что отправка задержана. Со связью ничего не меняется. Возвращает отписку.
 */
export function holdSubmitWhileOffline(target: Events, online: () => boolean, onHeld: () => void): () => void {
  const listener = (event: Event) => {
    if (online()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    onHeld();
  };
  target.addEventListener('submit', listener, { capture: true });
  return () => target.removeEventListener('submit', listener, { capture: true });
}

/**
 * Что показывает баннер: ничего, "нет связи", "нет связи, форма не отправлена" или "связь вернулась, отправьте ещё раз"
 * (последнее только после задержанной отправки: просто вернувшаяся связь не отвлекает).
 */
export type OfflineView = 'none' | 'offline' | 'held' | 'back';

export function offlineView(online: boolean, held: boolean): OfflineView {
  if (!online) return held ? 'held' : 'offline';
  return held ? 'back' : 'none';
}
