// Служебные запросы рабочего места из браузера (план IMP2, решение 3): присутствие, отметка просмотра, активность,
// непрочитанные, карточка звонка. Обычные запросы к обработчикам /api/agent/*, а не действия сервера: Next выполняет
// действия одного клиента по одному, и служебное действие задерживало действие сотрудника ("Взять себе"). Сессию,
// права и данные проверяют обработчики; ответы без кеша. Отказ (нет сессии, неверные данные) даёт исключение.

/**
 * Пауза перед служебными запросами открытия страницы (план IMP2, решение 3). Сразу после показа страницы сервер ещё
 * отвечает на предзагрузку ссылок, и пять служебных запросов в ту же секунду делили с первым действием сотрудника
 * ("Взять себе") сервер и пул соединений базы (замер 11.12.2026: ответ действия вдвое дольше). Ничего срочного в
 * них нет: присутствие живёт 60 секунд, срок бездействия 30 минут, счётчик и карточка звонка приходят и сигналом потока.
 */
export const SETTLE_MS = 1500;

export const WORKSPACE_API = {
  presence: '/api/agent/presence',
  seen: '/api/agent/seen',
  activity: '/api/agent/activity',
  unread: '/api/agent/unread',
  callCard: '/api/agent/call-card',
} as const;

async function read<T>(response: Response): Promise<T> {
  if (!response.ok) throw new Error(`workspace request failed: ${response.status}`);
  return (response.status === 204 ? null : await response.json()) as T;
}

/** GET со своей страницы, без кеша браузера. */
export async function workspaceGet<T>(url: string): Promise<T> {
  return read<T>(await fetch(url, { cache: 'no-store', credentials: 'same-origin', headers: { accept: 'application/json' } }));
}

/** POST с телом JSON со своей страницы (обработчик проверяет Origin и тип тела). */
export async function workspacePost<T>(url: string, body: unknown): Promise<T> {
  return read<T>(
    await fetch(url, {
      method: 'POST',
      cache: 'no-store',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
    }),
  );
}
