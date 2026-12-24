'use client';

import { createContext, useCallback, useContext, useRef, useState } from 'react';
import { EMBED_SESSION_HEADER } from '@/lib/embed-session';
import type { WidgetHints } from './protocol';

// Общее состояние страницы виджета (план M6, задачи 5-7): токен виджета в памяти, подсказки хозяина, тексты, переходы.
// Два поставщика: EmbedSession (iframe в Smartup Web, токен контекста через postMessage) и MobileSession (страница
// /m/report, токен контекста во фрагменте адреса). Экраны "Сообщить" и "Мои обращения" одни и те же.
//
// Токен виджета живёт только здесь, в памяти страницы: ни localStorage, ни sessionStorage, ни куки (решение 1).
// Каждый запрос к API виджета несёт его в заголовке Authorization; сессия портала страницами виджета не читается.

export type WidgetStatus = 'waiting' | 'ready' | 'refused' | 'denied' | 'expired' | 'unavailable' | 'offline';

/** Тексты страниц виджета: готовые строки с сервера, подстановки вида {name} заменяет fill. */
export type WidgetLabels = Record<string, string>;

/** Куда перейти внутри виджета. Во фрейме это адреса /embed/*, на странице приложения смена экрана без перехода. */
export type WidgetTab = 'help' | 'report' | 'tickets' | 'whatsNew' | 'chat';
export type WidgetNav = Record<WidgetTab, () => void> & { ticket(number: number): void; portalHref(path: string): string };

type WidgetRequestInit = { method?: string; body?: unknown; signal?: AbortSignal | null; accept?: string | null };

export type WidgetSession = {
  status: WidgetStatus;
  /** После 401 фрейм скрыт до продления. При возврате обновляется счётчик выпусков. */
  renewing?: boolean;
  platform: 'web' | 'android' | 'ios' | null;
  locale: string;
  /** Пользователь и организация из токена виджета: только для ключа черновика на устройстве, не для прав. */
  draftScope: string | null;
  /** Чат с поддержкой включён организации из токена (решение 0304): по нему видна вкладка "Чат". Права проверяет сервер. */
  chatEnabled: boolean;
  hints: WidgetHints;
  labels: WidgetLabels;
  /** Запрос к API портала с токеном виджета. 401: поставщик просит новый токен контекста. */
  request(path: string, init?: WidgetRequestInit): Promise<Response>;
  /**
   * Справочник модулей формы "Сообщить", один на сессию (аудит удобства 06.12.2026, П10; план UX7, решение 12). Есть у
   * фрейма (EmbedSession); нет: форма спрашивает справочник сама при каждом показе.
   */
  formModules?: () => Promise<FormModule[]>;
  ticketCreated(number: number): void;
  reportUnread?(count: number): void;
  close: (() => void) | null;
  nav: WidgetNav;
};

/** Модуль Smartup в выборе формы "Сообщить" (GET /api/embed/form). */
export type FormModule = { id: string; code: string; name: string };

/**
 * Загрузка справочника модулей формы один раз (П10): одновременные вызовы ждут один запрос, повторные берут готовый
 * список. Сбой не запоминается: форма получает пустой список, следующий показ спросит снова.
 */
export function formModulesLoader(request: (path: string) => Promise<Response>, locale: string): () => Promise<FormModule[]> {
  let pending: Promise<FormModule[]> | null = null;
  return () => {
    pending ??= request(`/api/embed/form?locale=${locale}`)
      .then(async (response) => {
        if (!response.ok) throw new Error(`form ${response.status}`);
        return ((await response.json()) as { modules: FormModule[] }).modules;
      })
      .catch(() => {
        pending = null;
        return [];
      });
    return pending;
  };
}

export const WidgetContext = createContext<WidgetSession | null>(null);

export function useWidget(): WidgetSession {
  const session = useContext(WidgetContext);
  if (!session) throw new Error('useWidget: нет поставщика сессии виджета');
  return session;
}

/** Строка с подстановками {name}. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => (name in values ? String(values[name]) : match));
}

// Граница состояния экрана и повторных запросов. Подпись и право доступа проверяет только сервер.
function widgetScope(token: string | null) {
  if (!token) return null;
  try {
    const part = token.split('.')[1] ?? '';
    const { sub, org, srv } = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
    if (![sub, org, srv].every(value => typeof value === 'string' && value.length)) return null;
    return { key: JSON.stringify([sub, org, srv]), draft: `${sub}:${org}` };
  } catch {
    return null;
  }
}

/** Платформа из полезной части токена виджета (подсказка для экрана; права проверяет сервер). */
export function platformOf(token: string): WidgetSession['platform'] {
  try {
    const part = token.split('.')[1] ?? '';
    const plt = (JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/'))) as { plt?: unknown }).plt;
    return plt === 'web' || plt === 'android' || plt === 'ios' ? plt : null;
  } catch {
    return null;
  }
}

export type Exchange = { token: string; expiresIn: number; chatEnabled: boolean } | { failed: Exclude<WidgetStatus, 'waiting' | 'ready' | 'refused'> };

/** Обмен токена контекста на токен виджета (POST /api/embed/session). Текущий токен виджета отличает продление. */
export async function exchangeContextToken(contextToken: string, current: string | null): Promise<Exchange> {
  let response: Response;
  try {
    response = await fetch('/api/embed/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(current ? { Authorization: `Bearer ${current}` } : {}) },
      body: JSON.stringify({ contextToken }),
      credentials: 'omit',
      cache: 'no-store',
    });
  } catch {
    return { failed: 'offline' };
  }
  if (response.status === 401) return { failed: 'expired' };
  if (response.status === 403) return { failed: 'denied' };
  if (!response.ok) return { failed: 'unavailable' };
  const body = (await response.json().catch(() => null)) as { embedToken?: unknown; expiresIn?: unknown; chatEnabled?: unknown } | null;
  if (typeof body?.embedToken !== 'string' || !widgetScope(body.embedToken) || typeof body.expiresIn !== 'number') return { failed: 'unavailable' };
  return { token: body.embedToken, expiresIn: body.expiresIn, chatEnabled: body.chatEnabled === true };
}

/** Запрос к API виджета с токеном. Без кук: credentials omit. */
export function widgetFetch(token: string | null, path: string, init: WidgetRequestInit = {}): Promise<Response> {
  return fetch(path, {
    method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(init.accept ? { Accept: init.accept } : {}) },
    signal: init.signal,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    credentials: 'omit',
    cache: 'no-store',
  });
}

/**
 * Запрос с одним повтором после 401. Токен виджета мог истечь, пока компьютер спал: таймер продления в спящей вкладке
 * не срабатывает. renew просит у хозяина новый токен и ждёт его; нет токена: странице уходит прежний ответ 401.
 * Ответ 401 значит, что сервер отказал до выполнения запроса, поэтому повтор не создаст обращение дважды.
 */
export async function requestWithRenewal(
  send: (token: string | null) => Promise<Response>, current: string | null,
  renew: () => Promise<string | null>, active: () => boolean = () => true,
  latest: () => string | null = () => current,
): Promise<Response> {
  const stale = () => new Response(null, { status: 401 });
  if (!active()) return stale();
  const response = await send(current);
  if (!active()) return stale();
  if (response.status !== 401) return response;
  // Пока шёл запрос, плановое продление могло уже закончиться.
  const installed = latest();
  const fresh = installed !== current ? installed : await renew();
  if (!active()) return stale();
  const scope = widgetScope(current);
  if (!fresh || !scope || scope.key !== widgetScope(fresh)?.key) return response;
  const retry = await send(fresh);
  return active() ? retry : stale();
}

const noRenewal = async () => null;

/** При смене пользователя, организации или сервера старые обработчики больше не получают токен.
 * При обычном продлении сохраняются и экран, и привязка незавершённых запросов. */
export function useWidgetAccess(setStatus: (status: WidgetStatus) => void, renew: () => Promise<string | null> = noRenewal) {
  const token = useRef<string | null>(null);
  const live = useRef<ReturnType<typeof widgetScope>>(null);
  const [scope, setScope] = useState<ReturnType<typeof widgetScope>>(null);
  const install = useCallback((value: string | null) => {
    token.current = value;
    const next = widgetScope(value);
    if (live.current?.key === next?.key) return;
    live.current = next;
    setScope(next);
  }, []);
  const active = useCallback(() => scope !== null && live.current === scope, [scope]);
  const request = useCallback<WidgetSession['request']>(async (path, init) => {
    let sent = token.current;
    const response = await requestWithRenewal(value => {
      sent = value;
      return widgetFetch(value, path, init);
    }, sent, renew, active, () => token.current);
    // Один и тот же 403 у отказа сессии и отказа отдельной операции. Признак ставит проверка актора.
    const denied = response.status === 403 && response.headers.get(EMBED_SESSION_HEADER) === 'denied';
    if (active() && token.current === sent && (response.status === 401 || denied)) {
      install(null);
      setStatus(denied ? 'denied' : 'expired');
    }
    return response;
  }, [active, install, renew, setStatus]);
  return { token, install, scope, active, request };
}
