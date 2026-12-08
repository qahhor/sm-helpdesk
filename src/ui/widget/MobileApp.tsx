'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HelpView } from './HelpView';
import { WhatsNewView } from './WhatsNewView';
import { captureMobileContext, hasMobileToken, onMobileToken, readMobileAddress, takeMobileToken } from './mobile-context';
import type { WidgetHints } from './protocol';
import { ReportView } from './ReportView';
import { draftScopeOf, exchangeContextToken, platformOf, type WidgetLabels, type WidgetNav, WidgetContext, type WidgetSession, type WidgetStatus, widgetFetch } from './session';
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

type View = { name: 'help' | 'report' | 'tickets' | 'whatsNew' | 'chat' } | { name: 'ticket'; number: number };

export function MobileApp({ locale, labels, accept, maxFiles, initialMode, hints }: { locale: string; labels: WidgetLabels; accept: string; maxFiles: number; initialMode: 'report' | 'help' | 'whatsNew'; hints: WidgetHints }) {
  const [status, setStatus] = useState<WidgetStatus>('waiting');
  const [draftScope, setDraftScope] = useState<string | null>(null);
  const [platform, setPlatform] = useState<WidgetSession['platform']>(null);
  const [chatEnabled, setChatEnabled] = useState(false);
  const [view, setView] = useState<View>({ name: initialMode });
  const token = useRef<string | null>(null);
  const expiry = useRef<ReturnType<typeof setTimeout> | null>(null);
  const busy = useRef(false);

  const exchange = useCallback(async (contextToken: string) => {
    const result = await exchangeContextToken(contextToken, token.current);
    if ('failed' in result) {
      token.current = null;
      return setStatus(result.failed);
    }
    token.current = result.token;
    setDraftScope(draftScopeOf(result.token));
    setPlatform(platformOf(result.token));
    setChatEnabled(result.chatEnabled);
    setStatus('ready');
    if (expiry.current) clearTimeout(expiry.current);
    expiry.current = setTimeout(() => {
      token.current = null;
      setStatus('expired');
    }, result.expiresIn * 1000);
  }, []);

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
  }, [pump]);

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
      async request(path, init) {
        const response = await widgetFetch(token.current, path, init);
        if (response.status === 401) {
          token.current = null;
          setStatus('expired');
        }
        return response;
      },
      authHeaders: (): Record<string, string> => (token.current ? { Authorization: `Bearer ${token.current}` } : {}),
      ticketCreated: () => undefined,
      close: null,
      nav,
    }),
    [status, platform, locale, draftScope, chatEnabled, labels, hints, nav],
  );

  return (
    <WidgetContext.Provider value={session}>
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
