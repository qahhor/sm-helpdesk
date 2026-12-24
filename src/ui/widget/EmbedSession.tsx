'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { acceptHostMessage, resolveHostOrigin, sendToHost, type WidgetHints } from './protocol';
import {
  exchangeContextToken,
  formModulesLoader,
  platformOf,
  useWidgetAccess,
  type WidgetLabels,
  type WidgetNav,
  WidgetContext,
  type WidgetSession,
  type WidgetStatus,
} from './session';

// Поставщик сессии страницы виджета во фрейме Smartup Web (план M6, задачи 4 и 5; решения 1, 8 и 16).
//
// 1. Адрес хозяина: location.ancestorOrigins или параметр ?origin= загрузчика, только из адресов встраивания сервера
//    (список приходит с сервера по ключу ?key=). Нет адреса: страница никому ничего не отправляет.
// 2. Хозяину уходит ready, в ответ приходит init с токеном контекста, подсказками, темой и языком.
// 3. Токен контекста меняется на токен виджета (POST /api/embed/session). Токен виджета только в памяти.
// 4. За минуту до истечения токена виджета, и при ответе 401, хозяину уходит need-token, в ответ приходит token.
//    Запрос с ответом 401 ждёт новый токен и повторяется один раз (решение 0061).
// Сообщения принимаются только из window.parent с адреса хозяина и только по схеме (src/ui/widget/protocol.ts).

const RENEW_BEFORE_SEC = 60;
// Сколько запрос после ответа 401 ждёт новый токен от хозяина (замечание M5 проверки M6).
const RENEW_WAIT_MS = 20_000;

export function EmbedSession({ allowed, locale, labels, children }: { allowed: string[]; locale: string; labels: WidgetLabels; children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const key = search.get('key') ?? '';
  const originParam = search.get('origin');
  const [status, setStatus] = useState<WidgetStatus>('waiting');
  const [hints, setHints] = useState<WidgetHints>({});
  const [platform, setPlatform] = useState<WidgetSession['platform']>(null);
  const [chatEnabled, setChatEnabled] = useState(false);
  const latest = useRef<ReturnType<typeof exchangeContextToken> | null>(null);
  const hostOrigin = useRef<string | null>(null);
  const renewTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const expiry = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [renewing, setRenewing] = useState(false);
  // Запросы, которые после ответа 401 ждут следующий токен виджета.
  const waiters = useRef<((token: string | null) => void)[]>([]);

  const askForToken = useCallback(() => {
    sendToHost(window.parent, hostOrigin.current, { type: 'need-token' });
  }, []);

  /** Следующий токен виджета: просит у хозяина новый токен контекста и ждёт обмена. Не дождался: null. */
  const nextToken = useCallback(
    () =>
      new Promise<string | null>((resolve) => {
        const timer = setTimeout(() => {
          waiters.current = waiters.current.filter((waiter) => waiter !== done);
          resolve(null);
        }, RENEW_WAIT_MS);
        const done = (value: string | null) => {
          clearTimeout(timer);
          resolve(value);
        };
        // Несколько запросов с ответом 401 сразу: хозяина просят один раз.
        if (waiters.current.push(done) === 1) {
          setRenewing(true);
          askForToken();
        }
      }),
    [askForToken],
  );

  const { token, install, scope, active, request } = useWidgetAccess(setStatus, nextToken);
  const draftScope = scope?.draft ?? null;
  const exchange = useCallback(
    async (contextToken: string) => {
      const pending = exchangeContextToken(contextToken, token.current);
      latest.current = pending;
      const result = await pending;
      if (latest.current !== pending) return;
      latest.current = null;
      const settle = (value: string | null) => {
        for (const resolve of waiters.current.splice(0)) resolve(value);
      };
      if ('failed' in result) {
        // Продление не удалось, а прежний токен ещё действует: работа продолжается до его срока.
        if (result.failed === 'denied') install(null);
        if (!token.current) setStatus(result.failed);
        settle(null);
        return;
      }
      install(result.token);
      settle(result.token);
      setPlatform(platformOf(result.token));
      setChatEnabled(result.chatEnabled);
      setStatus('ready');
      setRenewing(false);
      if (renewTimer.current) clearTimeout(renewTimer.current);
      if (expiry.current) clearTimeout(expiry.current);
      renewTimer.current = setTimeout(askForToken, Math.max(5, result.expiresIn - RENEW_BEFORE_SEC) * 1000);
      // Хозяин может не ответить, а запрос превью зависнуть. Срок действует независимо от них.
      expiry.current = setTimeout(() => {
        if (token.current !== result.token) return;
        install(null);
        settle(null);
        setStatus('expired');
      }, result.expiresIn * 1000);
    },
    [askForToken, install, token],
  );

  useEffect(() => {
    hostOrigin.current = resolveHostOrigin({
      allowed,
      ancestorOrigins: (window.location as Location & { ancestorOrigins?: DOMStringList }).ancestorOrigins as unknown as ArrayLike<string> | undefined,
      param: originParam,
      framed: window.parent !== window,
    });
    if (!hostOrigin.current) {
      setStatus('refused');
      return;
    }
    const onMessage = (event: MessageEvent) => {
      const message = acceptHostMessage(event, { parent: window.parent, hostOrigin: hostOrigin.current });
      if (!message) return;
      if (message.type === 'init') {
        setHints(message.hints);
        if (message.theme) document.documentElement.classList.toggle('dark', message.theme === 'dark');
        void exchange(message.token);
      } else if (message.type === 'token') void exchange(message.token);
      else setHints(message.hints);
    };
    // Esc внутри фрейма закрывает панель: событие клавиатуры фрейма до страницы хозяина не доходит.
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') sendToHost(window.parent, hostOrigin.current, { type: 'close' });
    };
    window.addEventListener('message', onMessage);
    document.addEventListener('keydown', onKey);
    sendToHost(window.parent, hostOrigin.current, { type: 'ready' });
    return () => {
      latest.current = null;
      window.removeEventListener('message', onMessage);
      document.removeEventListener('keydown', onKey);
      if (renewTimer.current) clearTimeout(renewTimer.current);
      if (expiry.current) clearTimeout(expiry.current);
    };
    // Подключение один раз: адрес хозяина и список не меняются за жизнь фрейма.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const nav = useMemo<WidgetNav>(() => {
    // Ключ встраивания и адрес хозяина остаются в адресе при каждом переходе внутри фрейма (решение 0058).
    const query = `?key=${encodeURIComponent(key)}${originParam ? `&origin=${encodeURIComponent(originParam)}` : ''}`;
    const go = (path: string) => {
      const target = `/${locale}/embed/${path}${query}`;
      if (pathname !== target.split('?')[0]) router.push(target);
    };
    return {
      help: () => go('help'),
      whatsNew: () => go('whats-new'),
      report: () => go('report'),
      tickets: () => go('tickets'),
      chat: () => go('chat'),
      ticket: (number) => go(`tickets/${number}`),
      portalHref: (path) => `/${locale}${path}`,
    };
  }, [key, originParam, locale, pathname, router]);

  // Справочник общий только для экранов одной сессии фрейма.
  const formModules = useMemo(() => formModulesLoader(request, locale), [request, locale]);

  // Превью ответа у свёрнутой кнопки (план GAP1, CR-2; решение 0521): раз в 2 минуты и при возврате на вкладку.
  useEffect(() => {
    if (status !== 'ready' || renewing) return;
    let live = true;
    const pull = () => {
      if (document.visibilityState === 'visible')
        void request('/api/embed/replies')
          .then(async (r) => {
            if (!r.ok) return;
            const preview = (await r.json()) as { count: number; number: number | null; text: string | null };
            if (live && active()) sendToHost(window.parent, hostOrigin.current, { type: 'reply-preview', ...preview });
          })
          .catch(() => {});
    };
    pull();
    const timer = setInterval(pull, 120_000);
    document.addEventListener('visibilitychange', pull);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', pull);
      sendToHost(window.parent, hostOrigin.current, { type: 'reply-preview', count: 0, number: null, text: null });
      sendToHost(window.parent, hostOrigin.current, { type: 'unread-releases', count: 0 });
    };
  }, [status, request, active, renewing]);

  const session = useMemo<WidgetSession>(
    () => ({
      status,
      renewing,
      platform,
      locale,
      draftScope,
      chatEnabled,
      hints,
      labels,
      request,
      formModules,
      ticketCreated: (number) => active() && sendToHost(window.parent, hostOrigin.current, { type: 'ticket-created', number }),
      reportUnread: (count) => !waiters.current.length && active() && sendToHost(window.parent, hostOrigin.current, { type: 'unread-releases', count }),
      close: () => sendToHost(window.parent, hostOrigin.current, { type: 'close' }),
      nav,
    }),
    [status, renewing, platform, locale, draftScope, chatEnabled, hints, labels, request, formModules, nav, active],
  );

  // При 401 убираем прежние данные с экрана, сохраняя состояние формы для единственного повтора.
  const waiting = renewing && status === 'ready';
  return (
    <WidgetContext.Provider key={scope?.key} value={session}>
      {waiting && <p role="status">{labels['panel.waiting']}</p>}
      <div hidden={waiting} inert={waiting}>{children}</div>
    </WidgetContext.Provider>
  );
}
