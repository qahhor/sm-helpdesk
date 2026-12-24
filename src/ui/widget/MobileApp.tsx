'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HelpView } from './HelpView';
import { WhatsNewView } from './WhatsNewView';
import { captureMobileContext, hasMobileToken, onMobileToken, readMobileAddress, takeMobileToken } from './mobile-context';
import { postToApp } from './mobile-bridge';
import type { MobileStart } from './mobile-start';
import type { WidgetHints } from './protocol';
import { ReportView } from './ReportView';
import { exchangeContextToken, platformOf, useWidgetAccess, type WidgetLabels, type WidgetNav, WidgetContext, type WidgetSession, type WidgetStatus } from './session';
import { TicketView } from './TicketView';
import { ChatTab } from './ChatTab';
import { TicketsView } from './TicketsView';
import { WidgetFrame } from './WidgetFrame';

// Страница для мобильного приложения /{язык}/m/report#ctx=<токен> (план M6, задача 7; FR-WG-08, ТЗ 11.9).
//
// Приложение открывает страницу во встроенном браузере с токеном контекста после #: фрагмент не уходит на сервер и
// в журнал. До первого запроса и до оживления страницы его ловит и убирает из адресной строки и записи истории
// mobile-context.ts. Последний пойманный токен страница меняет на токен виджета, который живёт только в памяти.
// Переход к "Мои обращения" и к обращению идёт сменой экрана без перезагрузки. Без токена, после перезагрузки и по истечении токена страница
// просит открыть её заново из приложения: продлить токен некому, хозяина с getContextToken здесь нет.

type View = MobileStart;

export function MobileApp({ locale, labels, accept, maxFiles, initialView, hints }: { locale: string; labels: WidgetLabels; accept: string; maxFiles: number; initialView: MobileStart; hints: WidgetHints }) {
  const [status, setStatus] = useState<WidgetStatus>('waiting');
  const { token, install, scope, active, request } = useWidgetAccess(setStatus);
  const draftScope = scope?.draft ?? null;
  const [platform, setPlatform] = useState<WidgetSession['platform']>(null);
  const [chatEnabled, setChatEnabled] = useState(false);
  const [view, setView] = useState<View>(initialView);
  const expiry = useRef<ReturnType<typeof setTimeout> | null>(null);
  const busy = useRef(false);

  const exchange = useCallback(async (contextToken: string) => {
    if (expiry.current) clearTimeout(expiry.current);
    const pending = exchangeContextToken(contextToken, token.current);
    // Смена фрагмента может означать вход другого пользователя. Закрываем доступ до обмена.
    install(null);
    setStatus('waiting');
    const result = await pending;
    if (hasMobileToken()) return;
    if ('failed' in result) {
      install(null);
      return setStatus(result.failed);
    }
    install(result.token);
    setPlatform(platformOf(result.token));
    setChatEnabled(result.chatEnabled);
    setStatus('ready');
    expiry.current = setTimeout(() => {
      install(null);
      setStatus('expired');
    }, result.expiresIn * 1000);
  }, [install, token]);

  // Обмены идут по одному: токен, пришедший во время обмена, ждёт его конца, и последним обрабатывается последний.
  const pump = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      for (let next = takeMobileToken(); next; next = takeMobileToken()) await exchange(next);
    } finally {
      busy.current = false;
    }
  }, [exchange]);

  useEffect(() => {
    // Обычно токен уже пойман до оживления (src/instrumentation-client.ts). Оживление могло вернуть в адрес уже взятый
    // фрагмент: чтение убирает его снова.
    captureMobileContext();
    readMobileAddress();
    if (!hasMobileToken() && !busy.current && !token.current) setStatus('expired');
    const off = onMobileToken(() => void pump());
    void pump();
    return () => {
      off();
      if (expiry.current) clearTimeout(expiry.current);
    };
  }, [pump, token]);

  useEffect(() => {
    if (status !== 'ready') return;
    return () => {
      postToApp({ type: 'unread', count: 0 });
      postToApp({ type: 'unread-releases', count: 0 });
    };
  }, [status, scope]);

  // Значок приложения Smartup (план MOB1, задача 2): число непрочитанных уведомлений после входа и при каждой смене
  // экрана; открытое обращение сервер уже отметил прочитанным. Моста нет (обычный браузер): ничего не уходит.
  useEffect(() => {
    if (status !== 'ready') return;
    let current = true;
    void request('/api/embed/unread')
      .then(async (response) => {
        if (!response.ok || !current) return;
        const { unread } = (await response.json()) as { unread: unknown };
        if (current && active() && typeof unread === 'number') postToApp({ type: 'unread', count: unread });
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [status, view, request, active]);

  const nav = useMemo<WidgetNav>(
    () => ({
      help: () => setView({ name: 'help' }),
      whatsNew: () => setView({ name: 'whatsNew' }),
      report: () => setView({ name: 'report' }),
      tickets: () => setView({ name: 'tickets' }),
      chat: () => setView({ name: 'chat' }),
      ticket: (number) => setView({ name: 'ticket', number }),
      portalHref: (path) => `/${locale}${path}`,
    }),
    [locale],
  );

  const session = useMemo<WidgetSession>(
    () => ({
      status,
      platform,
      locale,
      draftScope,
      chatEnabled,
      hints,
      // Отказ и истёкший сеанс на этой странице лечатся одним: открыть её заново из приложения.
      labels: { ...labels, 'panel.expired': labels['mobile.reopen'] ?? '', 'panel.refused': labels['mobile.reopen'] ?? '' },
      request,
      ticketCreated: () => undefined,
      // Число новых релизов "Что нового" тоже уходит приложению для значка (KB-51, решения 0250, 0254).
      reportUnread: (count: number) => active() && postToApp({ type: 'unread-releases', count }),
      close: null,
      nav,
    }),
    [status, platform, locale, draftScope, chatEnabled, labels, hints, nav, request, active],
  );

  return (
    <WidgetContext.Provider key={scope?.key} value={session}>
      <WidgetFrame active={view.name === 'ticket' ? 'tickets' : view.name}>
        {view.name === 'help' && <HelpView />}
        {view.name === 'whatsNew' && <WhatsNewView />}
        {view.name === 'report' && <ReportView accept={accept} maxFiles={maxFiles} />}
        {view.name === 'tickets' && <TicketsView />}
        {view.name === 'chat' && <ChatTab accept={accept} maxFiles={maxFiles} />}
        {view.name === 'ticket' && <TicketView key={view.number} number={view.number} accept={accept} maxFiles={maxFiles} />}
      </WidgetFrame>
    </WidgetContext.Provider>
  );
}
