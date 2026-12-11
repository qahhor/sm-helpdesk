'use client';

import { useRouter } from 'next/navigation';
import { createContext, type ReactNode, startTransition, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Alert } from '@/ui/components/alert';
import { noticeCookieValue, type TicketActionNotice, TICKET_NOTICE_COOKIE } from './notice-cookie';

// Итог действия в шапке обращения по ответу действия (план IMP2, решение 4). "Взять себе" и смена статуса раньше
// показывали итог только после перерисовки всей страницы в ответе действия (около секунды и больше на занятом сервере).
// Теперь кнопка в браузере получает коды итога ответом действия без страницы, сразу показывает итог на месте сообщений
// страницы, записывает cookie итога (как сервер, решение 0321) и перечитывает страницу. Перечитанная страница
// показывает тот же итог сама (FocusNotice, напоминание об отметке знаний, сводка изменений), и ранний итог с той же
// отметкой показа скрывается. При отказе ("обращение уже взял другой") ранний итог - сразу сообщение об ошибке.
// До загрузки скриптов форма остаётся обычной формой действия сервера: итог через cookie и перечитывание, как раньше.

export type EarlyNoticeLabels = {
  /** Тексты "сделано" по коду. */
  done: Record<string, string>;
  /** Тексты отказов по коду, {holder} - кто взял обращение. */
  errors: Record<string, string>;
  /** "другой сотрудник", когда имя взявшего неизвестно. */
  someone: string;
};

type Ctx = { show: (notice: TicketActionNotice) => void; early: TicketActionNotice | null; labels: EarlyNoticeLabels | null };

const NoticeContext = createContext<Ctx>({ show: () => undefined, early: null, labels: null });
const noSubscribe = () => () => undefined;
/** Перечитывание не дошло (сеть): кнопки снова доступны, ранний итог снимается. */
const STALE_MS = 15_000;

/**
 * Ранний итог страницы обращения. noticeId - отметка показа итога, который уже показывает сама страница (из cookie):
 * как только он совпал с отметкой раннего итога, страница перечитана, и ранний итог снимается.
 */
export function TicketNoticeProvider({ noticeId, labels, children }: { noticeId: string | null; labels: EarlyNoticeLabels; children: ReactNode }) {
  const [early, setEarly] = useState<TicketActionNotice | null>(null);
  if (early && early.id === noticeId) setEarly(null);
  useEffect(() => {
    if (!early) return;
    const timer = window.setTimeout(() => setEarly(null), STALE_MS);
    return () => window.clearTimeout(timer);
  }, [early]);
  const show = useCallback((notice: TicketActionNotice) => setEarly(notice), []);
  const value = useMemo(() => ({ show, early, labels }), [show, early, labels]);
  return <NoticeContext.Provider value={value}>{children}</NoticeContext.Provider>;
}

function noticeText(notice: TicketActionNotice, labels: EarlyNoticeLabels): string {
  if (notice.done) return labels.done[notice.done] ?? '';
  const code = notice.error ?? 'other';
  return (labels.errors[code] ?? labels.errors.other ?? '').replace('{holder}', notice.holder ?? labels.someone);
}

/** Ранний итог над перепиской: виден, пока страница с тем же итогом не перечитана. */
export function EarlyNotice() {
  const { early, labels } = useContext(NoticeContext);
  if (!early || !labels) return null;
  const text = noticeText(early, labels);
  if (!text) return null;
  return (
    <div data-early-notice="">
      <Alert tone={early.error ? 'danger' : 'success'}>{text}</Alert>
    </div>
  );
}

/**
 * Форма действия шапки обращения с ранним итогом. action - действие сервера, которое с полем early=1 возвращает коды
 * итога (takeAction, statusAction). Пока страница перечитывается, кнопки формы недоступны: повторное нажатие не уходит.
 */
export function TicketActionForm({
  action,
  children,
  className,
  ...rest
}: {
  action: (form: FormData) => Promise<TicketActionNotice | null>;
  children: ReactNode;
  className?: string;
  'aria-label'?: string;
  'data-resolve-form'?: string;
}) {
  const enhanced = useSyncExternalStore(noSubscribe, () => true, () => false);
  const { show, early: pending } = useContext(NoticeContext);
  const router = useRouter();
  const early = async (form: FormData) => {
    form.set('early', '1');
    const notice = await action(form);
    if (!notice) return;
    // Тот же итог, что записал бы сервер: перечитанная страница покажет его сама (решение 0321).
    const secure = window.location.protocol === 'https:' ? '; secure' : '';
    document.cookie = `${TICKET_NOTICE_COOKIE}=${noticeCookieValue(notice)}; path=${window.location.pathname}; max-age=60; samesite=lax${secure}`;
    show(notice);
    startTransition(() => router.refresh());
  };
  return (
    // До загрузки скриптов обычная форма действия сервера: возвращённый итог не нужен, его покажет cookie.
    <form action={enhanced ? early : (action as unknown as (form: FormData) => Promise<void>)} className={className} {...rest}>
      <fieldset disabled={pending !== null} className="contents">
        {children}
      </fieldset>
    </form>
  );
}
