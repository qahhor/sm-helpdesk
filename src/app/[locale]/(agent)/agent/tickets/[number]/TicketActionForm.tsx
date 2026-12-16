'use client';

import { useRouter } from 'next/navigation';
import { createContext, type ReactNode, startTransition, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { deferAction, type DeferredAction, UNDO_DELAY_MS } from './deferred-action';
import { noticeCookieValue, type TicketActionNotice, TICKET_NOTICE_COOKIE } from './notice-cookie';

// Итог действия в шапке обращения по ответу действия (план IMP2, решение 4). "Взять себе" и смена статуса раньше
// показывали итог только после перерисовки всей страницы в ответе действия (около секунды и больше на занятом сервере).
// Теперь кнопка в браузере получает коды итога ответом действия без страницы, сразу показывает итог на месте сообщений
// страницы, записывает cookie итога (как сервер, решение 0321) и перечитывает страницу. Перечитанная страница
// показывает тот же итог сама (FocusNotice, напоминание об отметке знаний, сводка изменений), и ранний итог с той же
// отметкой показа скрывается. При отказе ("обращение уже взял другой") ранний итог - сразу сообщение об ошибке.
// До загрузки скриптов форма остаётся обычной формой действия сервера: итог через cookie и перечитывание, как раньше.
// Смена статуса уходит на сервер через 8 с с "Отменить" (веха U2, шаг U2-4в; решение 0384, выбор владельца 12.12):
// клиент не получает уведомление о статусе, который сотрудник тут же отменил. Уход со страницы отправляет сразу.

export type EarlyNoticeLabels = {
  /** Тексты "сделано" по коду. */
  done: Record<string, string>;
  /** Тексты отказов по коду, {holder} - кто взял обращение. */
  errors: Record<string, string>;
  /** "другой сотрудник", когда имя взявшего неизвестно. */
  someone: string;
  /** Ожидание отложенной смены статуса: {status} - название, {seconds} - срок. */
  pending: { status: string; undo: string; now: string; undone: string };
  /** Названия статусов по коду. */
  statuses: Record<string, string>;
};

type Pending = { text: string; deferred: DeferredAction };

type Ctx = {
  show: (notice: TicketActionNotice) => void;
  early: TicketActionNotice | null;
  labels: EarlyNoticeLabels | null;
  /** Отложить отправку формы на 8 с с "Отменить". */
  defer: (run: () => void, text: string) => void;
  pending: Pending | null;
  undone: boolean;
  cancel: () => void;
  flush: () => void;
};

const NoticeContext = createContext<Ctx>({
  show: () => undefined,
  early: null,
  labels: null,
  defer: (run) => run(),
  pending: null,
  undone: false,
  cancel: () => undefined,
  flush: () => undefined,
});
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
  const [pending, setPending] = useState<Pending | null>(null);
  const [undone, setUndone] = useState(false);
  const pendingRef = useRef<Pending | null>(null);
  const defer = useCallback((run: () => void, text: string) => {
    pendingRef.current?.deferred.flush();
    const deferred = deferAction(() => {
      pendingRef.current = null;
      setPending(null);
      run();
    });
    const next = { text, deferred };
    pendingRef.current = next;
    setUndone(false);
    setPending(next);
  }, []);
  const cancel = useCallback(() => {
    pendingRef.current?.deferred.cancel();
    pendingRef.current = null;
    setPending(null);
    setUndone(true);
  }, []);
  const flush = useCallback(() => pendingRef.current?.deferred.flush(), []);
  // Закрытие вкладки или переход: предупреждение браузера, при уходе действие всё равно отправляется сразу.
  useEffect(() => {
    if (!pending) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    const leave = () => pendingRef.current?.deferred.flush();
    window.addEventListener('beforeunload', warn);
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('beforeunload', warn);
      window.removeEventListener('pagehide', leave);
    };
  }, [pending]);
  // Переход внутри портала снимает страницу: отложенное действие уходит сразу.
  useEffect(() => () => pendingRef.current?.deferred.flush(), []);
  useEffect(() => {
    if (!undone) return;
    const timer = window.setTimeout(() => setUndone(false), UNDO_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [undone]);
  const value = useMemo(() => ({ show, early, labels, defer, pending, undone, cancel, flush }), [show, early, labels, defer, pending, undone, cancel, flush]);
  return <NoticeContext.Provider value={value}>{children}</NoticeContext.Provider>;
}

function noticeText(notice: TicketActionNotice, labels: EarlyNoticeLabels): string {
  if (notice.done) return labels.done[notice.done] ?? '';
  const code = notice.error ?? 'other';
  return (labels.errors[code] ?? labels.errors.other ?? '').replace('{holder}', notice.holder ?? labels.someone);
}

/** Отложить смену статуса на 8 с с "Отменить": для формы шапки и команды палитры (решение 0384). */
export function useDeferredStatus(): (run: () => void, to: string) => void {
  const { labels, defer } = useContext(NoticeContext);
  return useCallback(
    (run: () => void, to: string) => {
      if (!labels) return run();
      defer(run, labels.pending.status.replace('{status}', labels.statuses[to] ?? to).replace('{seconds}', String(UNDO_DELAY_MS / 1000)));
    },
    [labels, defer],
  );
}

/** Ожидание отложенного действия: текст, "Отменить" и "Применить сейчас". */
export function PendingNotice({ text, undo, now, onUndo, onNow }: { text: string; undo: string; now: string; onUndo: () => void; onNow: () => void }) {
  return (
    <div data-pending-action="">
      <Alert tone="info">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>{text}</span>
          <Button type="button" variant="secondary" size="small" onClick={onUndo} autoFocus>
            {undo}
          </Button>
          <Button type="button" variant="ghost" size="small" onClick={onNow}>
            {now}
          </Button>
        </div>
      </Alert>
    </div>
  );
}

/** Ранний итог над перепиской: виден, пока страница с тем же итогом не перечитана. */
export function EarlyNotice() {
  const { early, labels, pending, undone, cancel, flush } = useContext(NoticeContext);
  if (pending && labels) return <PendingNotice text={pending.text} undo={labels.pending.undo} now={labels.pending.now} onUndo={cancel} onNow={flush} />;
  if (undone && labels)
    return (
      <div data-pending-undone="">
        <Alert tone="info">{labels.pending.undone}</Alert>
      </div>
    );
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
  deferred = false,
  children,
  className,
  ...rest
}: {
  action: (form: FormData) => Promise<TicketActionNotice | null>;
  /** Смена статуса: отправка через 8 с с "Отменить" (решение 0384). */
  deferred?: boolean;
  children: ReactNode;
  className?: string;
  'aria-label'?: string;
  'data-resolve-form'?: string;
}) {
  const enhanced = useSyncExternalStore(noSubscribe, () => true, () => false);
  const { show, early: shown, pending } = useContext(NoticeContext);
  const deferStatus = useDeferredStatus();
  const router = useRouter();
  const send = async (form: FormData) => {
    form.set('early', '1');
    const notice = await action(form);
    if (!notice) return;
    // Тот же итог, что записал бы сервер: перечитанная страница покажет его сама (решение 0321).
    const secure = window.location.protocol === 'https:' ? '; secure' : '';
    document.cookie = `${TICKET_NOTICE_COOKIE}=${noticeCookieValue(notice)}; path=${window.location.pathname}; max-age=60; samesite=lax${secure}`;
    show(notice);
    startTransition(() => router.refresh());
  };
  const early = (form: FormData) => {
    if (!deferred) return send(form);
    deferStatus(() => void send(form), String(form.get('to') ?? ''));
  };
  return (
    // До загрузки скриптов обычная форма действия сервера: возвращённый итог не нужен, его покажет cookie.
    <form action={enhanced ? early : (action as unknown as (form: FormData) => Promise<void>)} className={className} {...rest}>
      <fieldset disabled={shown !== null || pending !== null} className="contents">
        {children}
      </fieldset>
    </form>
  );
}

/** Отказ внутри окна (HDT2, И13): объявляется сразу и получает фокус, окно остаётся открытым для исправления. */
export function DialogRefusal({ text, at }: { text: string; at?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, [text, at]);
  return (
    <div ref={ref} tabIndex={-1} data-dialog-refusal="" className="outline-none">
      <Alert tone="danger">{text}</Alert>
    </div>
  );
}

/**
 * Форма окна действия обращения (HDT2, И13): "Объединить", "Передать", "Вернуть". Отказ показывается в самом окне,
 * а не за затемнённым фоном; успех закрывает окно (onDone), показывает итог над перепиской и перечитывает страницу,
 * как TicketActionForm. До загрузки скриптов обычная форма действия сервера.
 */
export function DialogActionForm({
  action,
  onDone,
  children,
  className,
  ...rest
}: {
  action: (form: FormData) => Promise<TicketActionNotice | null>;
  onDone: () => void;
  children: ReactNode;
  className?: string;
  'data-sales-move'?: string;
}) {
  const enhanced = useSyncExternalStore(noSubscribe, () => true, () => false);
  const { show, labels } = useContext(NoticeContext);
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [refusal, setRefusal] = useState<{ text: string; values: [string, string][]; at: number } | null>(null);
  useEffect(() => {
    // React очищает поля формы после действия: после отказа введённое возвращается, чтобы исправить и повторить.
    const form = formRef.current;
    if (form && refusal) restoreFields(form, refusal.values);
  }, [refusal]);
  const send = async (form: FormData) => {
    form.set('early', '1');
    const values = [...form.entries()].filter((entry): entry is [string, string] => typeof entry[1] === 'string');
    const notice = await action(form);
    if (!notice) return;
    if (notice.error) {
      // В переходе действия: отказ показывается тем же обновлением, что очищает форму, и поля возвращаются после очистки.
      const text = labels ? noticeText(notice, labels) : notice.error;
      startTransition(() => setRefusal({ text, values, at: Date.now() }));
      // Обращение изменили другие: страница перечитывается, повтор пойдёт по свежему состоянию.
      if (notice.error === 'changed') startTransition(() => router.refresh());
      return;
    }
    setRefusal(null);
    const secure = window.location.protocol === 'https:' ? '; secure' : '';
    document.cookie = `${TICKET_NOTICE_COOKIE}=${noticeCookieValue(notice)}; path=${window.location.pathname}; max-age=60; samesite=lax${secure}`;
    show(notice);
    onDone();
    startTransition(() => router.refresh());
  };
  return (
    <form ref={formRef} action={enhanced ? send : (action as unknown as (form: FormData) => Promise<void>)} className={className} {...rest}>
      {refusal && <DialogRefusal text={refusal.text} at={refusal.at} />}
      {children}
    </form>
  );
}

/** Значения полей формы из отправленного набора: флажки по наличию значения, прочие поля первым значением имени. */
function restoreFields(form: HTMLFormElement, values: [string, string][]): void {
  for (const field of Array.from(form.elements)) {
    if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement || field instanceof HTMLSelectElement) || !field.name) continue;
    if (field instanceof HTMLInputElement && (field.type === 'hidden' || field.type === 'file')) continue;
    if (field instanceof HTMLInputElement && (field.type === 'checkbox' || field.type === 'radio')) {
      field.checked = values.some(([name, value]) => name === field.name && value === field.value);
      continue;
    }
    const value = values.find(([name]) => name === field.name);
    if (value) field.value = value[1];
  }
}
