'use client';

import { useCallback, useRef } from 'react';
import type { Locale } from '@/i18n/locales';

// Проверка "не робот" перед вопросом посетителя к ответу AI (веха K4, решение 14 плана; решения 0236, п. 6, и 0238).
// Тот же Cloudflare Turnstile, что у форм входа (решение 0018), но вызывается из страницы поиска: виджет рисуется по
// запросу (render=explicit) в место на странице, токен отдаётся в POST /api/kb/answer. Токен одноразовый: на каждый
// вопрос виджет сбрасывается. Без ключа сайта проверки нет, токен null, и сервер её тоже не требует. Сервис проверки
// не ответил: токен null, сервер отвечает bot_check, читатель видит статьи без ответа. Адрес скрипта и кадра виджета
// уже разрешён политикой CSP (script-src и frame-src challenges.cloudflare.com).

const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const WAIT_MS = 30_000;

type Turnstile = {
  render: (el: HTMLElement, opts: { sitekey: string; language: string; size: 'flexible'; callback: (token: string) => void; 'error-callback': () => void; 'expired-callback': () => void }) => string;
  reset: (id: string) => void;
};

const turnstile = () => (window as unknown as { turnstile?: Turnstile }).turnstile;

let loading: Promise<Turnstile | null> | null = null;

function loadTurnstile(): Promise<Turnstile | null> {
  const ready = turnstile();
  if (ready) return Promise.resolve(ready);
  loading ??= new Promise((done) => {
    const script = document.createElement('script');
    script.src = SCRIPT;
    script.async = true;
    script.onload = () => done(turnstile() ?? null);
    script.onerror = () => {
      loading = null;
      done(null);
    };
    document.head.append(script);
  });
  return loading;
}

/**
 * Токен проверки для одного вопроса. Возвращает функцию запроса токена и ref-функцию места виджета на странице. Без
 * ключа сайта функция сразу отвечает null.
 */
export function useBotToken(siteKey: string | undefined, locale: Locale): { request: () => Promise<string | null>; setSlot: (el: HTMLDivElement | null) => void } {
  const slot = useRef<HTMLDivElement | null>(null);
  const widget = useRef<string | null>(null);
  const pending = useRef<((token: string | null) => void) | null>(null);

  const request = useCallback(async (): Promise<string | null> => {
    if (!siteKey || !slot.current) return null;
    const api = await loadTurnstile();
    if (!api || !slot.current) return null;
    return new Promise<string | null>((done) => {
      const timer = setTimeout(() => finish(null), WAIT_MS);
      function finish(token: string | null) {
        clearTimeout(timer);
        pending.current = null;
        done(token);
      }
      pending.current = finish;
      try {
        if (widget.current) api.reset(widget.current);
        else
          widget.current = api.render(slot.current!, {
            sitekey: siteKey,
            language: locale,
            size: 'flexible',
            callback: (token) => pending.current?.(token),
            'error-callback': () => pending.current?.(null),
            'expired-callback': () => undefined,
          });
      } catch {
        finish(null);
      }
    });
  }, [siteKey, locale]);

  const setSlot = useCallback((el: HTMLDivElement | null) => {
    // Новое место (форма показана заново, например "Начать новый чат"): виджет старого места уже удалён вместе с ним,
    // поэтому рисуется новый, а не сбрасывается старый (проверка C4).
    if (el !== slot.current) widget.current = null;
    slot.current = el;
  }, []);
  return { request, setSlot };
}
