'use client';

import { ArrowRight, BookOpen, CheckCheck, Forward, LockKeyhole, Maximize2, Minimize2, Paperclip, Reply, SendHorizontal, Zap } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useActionState, useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/ui/components/dialog';
import { FilePicker, type FilePickerLabels } from '@/ui/components/file-picker';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { useDetailsClose } from '@/ui/components/DisclosureMenu';
import { DisclosureSummary } from '@/ui/components/DisclosureSummary';
import { Select } from '@/ui/components/select';
import { Textarea } from '@/ui/components/textarea';
import { filterTemplates, questionTrigger, slashQuery } from '@/lib/templates';
import { cn } from '@/ui/cn';
import { type ComposerState, saveDraftAction, staffMessageAction } from './actions';
import type { ArticlePickerLabels } from './ArticlePicker';
import { ChangedWarning, type ChangedLabels } from './ChangedWarning';
import { type DraftState, saveDraftOutcome, templateFieldProps } from './composer-field';
import { DraftMark } from './DraftMark';
import { TYPING_EVENT } from './PresenceBar';
import { TRANSFER_OPEN } from './transfer-event';
import { ReplyTranslationField, type ReplyTranslationLabels } from './ReplyTranslationField';
import { type PickerTemplate, TemplatePicker } from './TemplatePicker';
import { useHotkey } from '@/ui/hotkeys/bus';
import { type BeforeRefreshDetail, LIVE_BEFORE_REFRESH } from '@/ui/realtime/live';
import { KeyHint } from '@/ui/components/KeyHint';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Checkbox } from '@/ui/components/checkbox';

// Поле ответа агента (FR-AG-03, 8.4): ответ клиенту или внутренняя заметка. Режимы различаются цветом токена,
// подписью поля и текстом кнопки. Черновик на сервере через секунду после ввода и при уходе со страницы
// (FR-AG-21, UX-A-07). Если обращение изменили, пока агент писал, ответ не уходит (FR-AG-12).

export type ComposerLabels = {
  form: string;
  mode: string;
  modeReply: string;
  modeNote: string;
  sendOptions: string;
  noteOptions: string;
  replyPlaceholder: string;
  notePlaceholder: string;
  replyField: string;
  noteField: string;
  noteHint: string;
  waitForClient: string;
  send: string;
  saveNote: string;
  sendNext: string;
  /** Вторая кнопка в режиме заметки (проверка интерфейса, U18): заметка сохраняется, а не отправляется. */
  saveNoteNext: string;
  busy: string;
  draftSaved: string;
  /** "Черновик не сохранён" (план HDT1, К11): сохранение черновика упало, сотрудник видит это у кнопок. */
  draftFailed?: string;
  /** Подпись подсказки Ctrl+Enter у ответа и у заметки (план U2, шаг U2-4б). */
  keySend: string;
  keyNote: string;
  /** Кнопка телефона: файлы, канал и "ждём клиента" (ниже 1024 px свёрнуты; план CMP1-2, решение 0351). */
  more: string;
  /** Подтверждение ответа клиенту (план U2, шаг U2-4г; лист UX, решение владельца 12.12.2026). */
  /** null: без подтверждения (живой чат сайта, где ответы идут репликами разговора). */
  confirm: { title: string; text: string; send: string; cancel: string; close: string } | null;
  errors: Record<string, string>;
  changed: ChangedLabels;
  files: FilePickerLabels;
  templates: { open: string; list: string; empty: string; fallback: string };
  /** Выбор канала ответа (веха C0, 19.14): подпись, "только портал", "портал: всегда". */
  channel: { field: string; portalOnly: string; portalAlways: string };
  /** Высота поля на компьютере (CR-21, решение 0527): "Развернуть поле" и "Свернуть поле". */
  size: { expand: string; collapse: string };
};

// Высота поля ответа (CR-21 разбора Crisp, решение 0527): по умолчанию поле растёт по тексту до предела и дальше
// прокручивается, развёрнутое поле высокое с первой строки. Выбор помнит браузер сотрудника, не сервер: это вид, а не
// данные. Только от 1024 px: на телефоне поле прилипает к низу экрана и должно оставаться невысоким (CMP1-2).
const TALL_KEY = 'hub.composer.tall';
const TALL_EVENT = 'hub:composer-tall';

function subscribeTall(onChange: () => void): () => void {
  window.addEventListener(TALL_EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(TALL_EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

function readTall(): boolean {
  try {
    return window.localStorage.getItem(TALL_KEY) === '1';
  } catch {
    return false;
  }
}

function storeTall(value: boolean): void {
  try {
    if (value) window.localStorage.setItem(TALL_KEY, '1');
    else window.localStorage.removeItem(TALL_KEY);
  } catch {
    // Хранилище браузера закрыто: поле остаётся обычной высоты.
  }
  window.dispatchEvent(new Event(TALL_EVENT));
}

/** Канал ответа (CH-11): диалог канала, подпись и причина недоступности. */
export type ComposerChannel = { threadId: string; label: string; available: boolean; reason: string | null; note?: string | null };

type Props = {
  number: number;
  version: string;
  draft: { body: string; internal: boolean } | null;
  accept: string;
  maxFiles: number;
  /** Включённые шаблоны, уже на языке обращения (FR-AG-06). */
  templates: PickerTemplate[];
  /** Очередь и сортировка, из которых открыто обращение: для "Отправить и к следующему" (FR-AG-17). */
  queue: string;
  sort: string;
  /** Каналы клиента для ответа и канал по умолчанию (канал последнего сообщения клиента). Пусто: выбора нет. */
  channels?: { options: ComposerChannel[]; defaultThreadId: string | null };
  /** Перевод ответа на язык клиента (CMP1-1, часть В): только если язык обращения другой и AI-обработка разрешена. */
  translate?: ReplyTranslationLabels;
  /** Вставка статьи или решения по "?" и кнопкой "Статья" (план GAP1, CR-4): язык обращения и подписи окна. */
  articles?: { locale: string; labels: ArticlePickerLabels };
  /** "Отправить и решить" (холст, поле ответа; решение 0389 п.32): итоги и подписи окна. Нет: "Решено" сейчас недоступно. */
  resolve?: { resolutions: { value: string; label: string }[]; labels: ResolveLabels };
  /** "На вторую линию": подпись кнопки, открывающей окно передачи из шапки. Нет: передать нельзя. */
  transfer?: string;
  labels: ComposerLabels;
};

export type ResolveLabels = { open: string; title: string; text: string; resolution: string; resolutionHint: string; version: string; submit: string; cancel: string; close: string };

/** События страницы для поля ответа: перейти в режим и в поле (клавиши R, N), вставить шаблон (палитра). */
export const COMPOSER_FOCUS = 'hub:composer-focus';
export const COMPOSER_INSERT = 'hub:composer-insert';

const DRAFT_DELAY_MS = 1000;
// Окно вставки статьи грузится только при первом открытии (план GAP1, CR-4): бюджет скриптов страницы не растёт.
const ArticlePicker = dynamic(() => import('./ArticlePicker').then((m) => m.ArticlePicker), { ssr: false });
const INITIAL: ComposerState = { status: 'idle' };
const noop = () => () => undefined;

export function Composer({ number, version, draft, accept, maxFiles, templates, queue, sort, channels, translate, articles, resolve, transfer, labels }: Props) {
  const formId = useId();
  const [resolveOpen, setResolveOpen] = useState(false);
  const router = useRouter();
  const [state, action, pending] = useActionState(staffMessageAction, INITIAL);
  const [internal, setInternal] = useState(draft?.internal ?? false);
  const [body, setBody] = useState(draft?.body ?? '');
  const [uploading, setUploading] = useState(false);
  // Перевод есть, но не проверен, пуст или текст изменён после перевода: ответ не уходит (CMP1-1, часть В).
  const [translationBlocked, setTranslationBlocked] = useState(false);
  // Страница ожила (скрипты загружены): по отметке data-ready браузерные тесты ждут готовности формы.
  const ready = useSyncExternalStore(noop, () => true, () => false);
  const [saved, setSaved] = useState<DraftState>('idle');
  const saving = useRef<{ body: string; internal: boolean } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const extra = useMemo(() => ({ number }), [number]);
  const field = useRef<HTMLTextAreaElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const optionsRef = useRef<HTMLDetailsElement>(null);
  useDetailsClose(optionsRef);
  // Ответ клиенту отозвать нельзя: сначала подтверждение (план U2, шаг U2-4г; решение 0384). Заметка без него.
  const [confirmOpen, setConfirmOpen] = useState(false);
  // Ниже 1024 px поле ответа прилипает к низу экрана: файлы, канал и "ждём клиента" свёрнуты под кнопкой (CMP1-2).
  const [more, setMore] = useState(false);
  const tall = useSyncExternalStore(subscribeTall, readTall, () => false);
  const confirmed = useRef(false);
  const submitter = useRef<HTMLElement | null>(null);
  // "/" в начале слова открывает шаблоны (UX-A-05): откуда начинается код и что набрано.
  const [slash, setSlash] = useState<{ start: number; query: string } | null>(null);
  const [active, setActive] = useState(0);
  const [fallbackNote, setFallbackNote] = useState(false);
  const [channelThreadId, setChannelThreadId] = useState(channels?.defaultThreadId ?? '');
  // WhatsApp (веха C5, CH-32): остаток суточного окна у выбранного канала; поле выбора ссылается на подсказку.
  const windowNote = channels?.options.find((option) => option.threadId === channelThreadId)?.note ?? null;
  const found = slash ? filterTemplates(templates, slash.query) : [];
  // "?" в начале слова открывает окно вставки статьи (CR-4): где стоит знак (его заменит вставка) и открыто ли окно.
  const [picker, setPicker] = useState<{ open: boolean; at: number | null; caret: number }>({ open: false, at: null, caret: 0 });
  const [pickerLoaded, setPickerLoaded] = useState(false);

  const onBodyChange = (value: string, caret: number) => {
    // Окно открывает только набранный знак, а не удаление текста перед ним.
    const question = articles && value.length > body.length ? questionTrigger(value, caret) : null;
    if (question !== null) {
      setPickerLoaded(true);
      setPicker({ open: true, at: question, caret });
    }
    setBody(value);
    const next = internal ? null : slashQuery(value, caret);
    setSlash(next);
    if (next?.query !== slash?.query) setActive(0);
    // reply: публичный ответ, а не заметка: клиенту живого чата "поддержка печатает" (C3, решение 11).
    window.dispatchEvent(new CustomEvent(TYPING_EVENT, { detail: { reply: !internal } }));
  };

  /** Вставить шаблон вместо набранного "/код": текст на языке обращения, агент правит его дальше. */
  const pick = (template: PickerTemplate) => {
    const el = field.current;
    if (!slash || !el) return;
    const caret = el.selectionStart ?? body.length;
    const next = `${body.slice(0, slash.start)}${template.text}${body.slice(caret)}`;
    const at = slash.start + template.text.length;
    setBody(next);
    setSlash(null);
    setFallbackNote(template.fallback);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(at, at);
    });
  };

  /** Кнопка "Статья": окно вставки у каретки, без знака "?" (CR-4). */
  const openArticles = () => {
    setPickerLoaded(true);
    setPicker({ open: true, at: null, caret: field.current?.selectionStart ?? body.length });
  };

  /** Вставка из окна: вместо набранного "?" (если он ещё на месте) или у каретки; поле снова в фокусе. */
  const insertArticle = (text: string) => {
    const el = field.current;
    const at = picker.at !== null && body[picker.at] === '?' ? picker.at : null;
    const start = at ?? Math.min(picker.caret, body.length);
    const end = at !== null ? at + 1 : start;
    setBody(`${body.slice(0, start)}${text}${body.slice(end)}`);
    setPicker({ open: false, at: null, caret: start + text.length });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + text.length, start + text.length);
    });
  };

  /** Закрытие без вставки: набранный "?" остаётся, каретка там же. */
  const closeArticles = (open: boolean) => {
    if (open) return;
    const caret = picker.caret;
    setPicker({ open: false, at: null, caret });
    requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.setSelectionRange(caret, caret);
    });
  };

  /** Кнопка "Шаблон": ставит "/" у каретки и открывает список. */
  const openTemplates = () => {
    const el = field.current;
    if (!el) return;
    const caret = el.selectionStart ?? body.length;
    const before = body.slice(0, caret);
    const insert = before === '' || /\s$/.test(before) ? '/' : ' /';
    const next = `${before}${insert}${body.slice(caret)}`;
    onBodyChange(next, caret + insert.length);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(caret + insert.length, caret + insert.length);
    });
  };

  // Черновик через секунду после последнего ввода. Первый показ ничего не сохраняет.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setSaved('idle');
    saving.current = { body, internal };
    let current = true;
    let inFlight: Promise<'saved' | 'failed'> | undefined;
    const save = () => {
      if (inFlight) return inFlight;
      saving.current = null;
      inFlight = saveDraftOutcome(() => saveDraftAction({ number, body, internal })).then((result) => {
        if (current) {
          setSaved(result);
          if (result === 'failed') saving.current = { body, internal };
        }
        inFlight = undefined;
        return result;
      });
      return inFlight;
    };
    timer.current = window.setTimeout(save, DRAFT_DELAY_MS);

    // Переход Next.js не скрывает вкладку. При быстром выборе диалога дождёмся именно этого текста.
    // Если за время записи оператор продолжил ввод, остался на странице другой текст и уход отменяется.
    const workspace = formRef.current?.closest<HTMLElement>('[data-dialog-workspace]');
    let destination = '';
    const beforeSwitch = (event: MouseEvent) => {
      if ((!saving.current && !inFlight) || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
      if (!link || link.target || link.hasAttribute('download') || link.origin !== window.location.origin) return;
      if (!link.hasAttribute('data-dialog-number') && !link.pathname.endsWith('/agent/queues') && !link.pathname.endsWith('/agent/chats')) return;
      event.preventDefault();
      window.clearTimeout(timer.current);
      const href = link.pathname + link.search + link.hash;
      destination = href;
      void save().then((result) => {
        if (!current || destination !== href) return;
        destination = '';
        if (result === 'saved') router.push(href);
        else field.current?.focus();
      });
    };
    workspace?.addEventListener('click', beforeSwitch, true);
    return () => {
      current = false;
      window.clearTimeout(timer.current);
      workspace?.removeEventListener('click', beforeSwitch, true);
    };
  }, [number, body, internal, router]);

  // Уход со страницы: несохранённый черновик уходит сразу.
  useEffect(() => {
    const flush = () => {
      if (document.visibilityState !== 'hidden' || !saving.current) return;
      const pendingDraft = saving.current;
      saving.current = null;
      void saveDraftAction({ number, ...pendingDraft });
    };
    document.addEventListener('visibilitychange', flush);
    return () => document.removeEventListener('visibilitychange', flush);
  }, [number]);

  /** Показать изменения: текст сохраняется в черновик, страница перечитывается. */
  const showChanges = async () => {
    saving.current = null;
    await saveDraftAction({ number, body, internal }).catch(() => undefined);
    router.refresh();
  };

  // Перечитывание страницы по кнопке "Показать" (веха C0): текст ответа сначала уходит в черновик, поле его вернёт.
  useEffect(() => {
    const onBefore = (event: Event) => {
      const detail = (event as CustomEvent<BeforeRefreshDetail>).detail;
      window.clearTimeout(timer.current);
      saving.current = null;
      detail.wait.push(saveDraftAction({ number, body, internal }).catch(() => undefined));
    };
    window.addEventListener(LIVE_BEFORE_REFRESH, onBefore);
    return () => window.removeEventListener(LIVE_BEFORE_REFRESH, onBefore);
  }, [number, body, internal]);

  // Клавиши R и N и вставка шаблона из палитры (UX-A-02, UX-A-17).
  useEffect(() => {
    const onFocus = (event: Event) => {
      setInternal((event as CustomEvent<string>).detail === 'note');
      requestAnimationFrame(() => field.current?.focus());
    };
    const onInsert = (event: Event) => {
      const { text, fallback } = (event as CustomEvent<{ text: string; fallback: boolean }>).detail;
      const el = field.current;
      const caret = el?.selectionStart ?? body.length;
      setBody(`${body.slice(0, caret)}${text}${body.slice(caret)}`);
      setFallbackNote(fallback);
      requestAnimationFrame(() => {
        el?.focus();
        el?.setSelectionRange(caret + text.length, caret + text.length);
      });
    };
    const editor = field.current;
    const loadShared = (event: Event) => {
      const text = (event as CustomEvent<unknown>).detail;
      if (typeof text !== 'string' || !text.trim() || text.length > 5000 || !editor || editor.value || editor.form?.dataset.mode !== 'reply') return;
      setBody((current) => current || text);
    };
    editor?.addEventListener('hub:load-shared-reply', loadShared);
    window.addEventListener(COMPOSER_FOCUS, onFocus);
    window.addEventListener(COMPOSER_INSERT, onInsert);
    return () => {
      editor?.removeEventListener('hub:load-shared-reply', loadShared);
      window.removeEventListener(COMPOSER_FOCUS, onFocus);
      window.removeEventListener(COMPOSER_INSERT, onInsert);
    };
  }, [body]);
  // Ctrl+Enter отправляет, Ctrl+Shift+Enter отправляет и открывает следующее обращение очереди (FR-AG-17).
  const blocked = !internal && translationBlocked;
  const canSend = body.trim() !== '' && !pending && !uploading && !blocked;
  useHotkey('form.complete', useCallback(() => formRef.current?.requestSubmit(), []), canSend);
  useHotkey('reply.sendNext', useCallback(() => formRef.current?.requestSubmit(nextRef.current), []), canSend);

  const error = state.status === 'error' ? (labels.errors[state.code] ?? labels.errors.other) : null;
  const fieldLabel = internal ? labels.noteField : labels.replyField;
  return (
    <form
      ref={formRef}
      id={formId}
      action={action}
      // Отправка отменяет отложенное сохранение черновика: иначе оно вернуло бы уже отправленный текст (FR-AG-21).
      onSubmit={(event) => {
        // "Отправить всё равно" после предупреждения об изменениях: сотрудник уже подтвердил ответ, второго окна нет.
        const by = (event.nativeEvent as SubmitEvent).submitter;
        // "Отправить и решить": окно итога уже спросило, второго подтверждения нет.
        if (by?.getAttribute('name') === 'resolve') setResolveOpen(false);
        else if (!internal && labels.confirm && !confirmed.current && by?.getAttribute('name') !== 'acceptVersion') {
          event.preventDefault();
          submitter.current = by;
          setConfirmOpen(true);
          return;
        }
        confirmed.current = false;
        window.clearTimeout(timer.current);
        saving.current = null;
      }}
      aria-label={labels.form}
      className={cn(
        'flex min-w-0 flex-col gap-1.5 rounded-card border p-2 shadow-card has-[textarea:focus]:ring-2 has-[textarea:focus]:ring-ring/30',
        internal ? 'border-warning bg-warning-bg' : 'border-input bg-card has-[textarea:focus]:border-ring',
      )}
      data-mode={internal ? 'note' : 'reply'}
      data-ready={ready ? '' : undefined}
      // Пока сотрудник работает с полем (текст, заметка, канал не по умолчанию, файлы в data-live-scope), страница
      // не перечитывается сама по сигналу потока (веха C0): появляется плашка.
      data-live-dirty={body.trim() !== '' || internal || channelThreadId !== (channels?.defaultThreadId ?? '') ? '' : undefined}
      data-live-scope=""
    >
      <input type="hidden" name="number" value={number} />
      <input type="hidden" name="seenVersion" value={version} />
      <input type="hidden" name="internal" value={internal ? '1' : '0'} />
      <input type="hidden" name="queue" value={queue} />
      <input type="hidden" name="sort" value={sort} />
      {/* Подпись активного режима одновременно подписывает поле. Радиокнопки управляются стрелками и R/N. */}
      <div className="flex flex-wrap items-center gap-x-1 border-b border-border">
        <fieldset className="flex min-w-0 max-w-full items-stretch max-tablet:flex-1">
          <legend className="sr-only">{labels.mode}</legend>
          {([['reply', labels.modeReply, Reply], ['note', labels.modeNote, LockKeyhole]] as const).map(([value, label, Icon]) => {
            const selected = internal === (value === 'note');
            return (
              <span
                key={value}
                className={cn(
                  'relative inline-flex min-h-control-small min-w-0 items-center justify-center gap-1.5 border-b-2 px-1.5 text-center text-sm font-medium',
                  'has-[:focus-visible]:rounded-control has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
                  selected ? (internal ? 'border-foreground text-foreground' : 'border-primary text-link') : 'border-transparent text-secondary-foreground hover:bg-accent',
                )}
              >
                <Icon aria-hidden className="size-4 shrink-0" />
                {selected ? (
                  <Label htmlFor="composer-body" data-composer-mode-label="" className="font-semibold text-inherit">{label}</Label>
                ) : label}
                <input
                  type="radio"
                  name="mode"
                  aria-label={label}
                  value={value}
                  checked={selected}
                  className="absolute inset-0 size-full cursor-pointer appearance-none outline-none"
                  onChange={() => setInternal(value === 'note')}
                />
              </span>
            );
          })}
        </fieldset>
        <div className={cn('ms-auto flex items-center gap-1', saved === 'failed' && 'max-tablet:basis-full')}>
          {saved === 'idle' && (
            <span title={internal ? labels.keyNote : labels.keySend} className="max-laptop:hidden">
              <KeyHint keys="Ctrl+Enter" label="" />
            </span>
          )}
          <DraftMark state={saved} saved={labels.draftSaved} failed={labels.draftFailed} />
          <Button
            type="button" variant="ghost" size="icon" className="max-laptop:hidden"
            aria-pressed={tall} aria-controls="composer-body" aria-label={tall ? labels.size.collapse : labels.size.expand}
            title={tall ? labels.size.collapse : labels.size.expand}
            onClick={() => {
              storeTall(!tall);
              requestAnimationFrame(() => field.current?.focus());
            }}
            data-composer-size=""
          >
            {tall ? <Minimize2 aria-hidden className="size-4" /> : <Maximize2 aria-hidden className="size-4" />}
          </Button>
        </div>
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
      {state.status === 'changed' && <ChangedWarning changed={state.changed} version={state.version} labels={labels.changed} onShow={showChanges} />}
      <Label htmlFor="composer-body" className="sr-only">
        {fieldLabel}
      </Label>
      <Textarea
        id="composer-body"
        placeholder={internal ? labels.notePlaceholder : labels.replyPlaceholder}
        name="body"
        required
        maxLength={20000}
        ref={field}
        value={body}
        onChange={(event) => onBodyChange(event.target.value, event.target.selectionStart)}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !slash && tall && !event.nativeEvent.isComposing) {
            event.preventDefault();
            storeTall(false);
            return;
          }
          if (!slash || found.length === 0) return;
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setActive((index) => (index + (event.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length);
          } else if (event.key === 'Enter' || event.key === 'Tab') {
            const template = found[active];
            if (!template) return;
            event.preventDefault();
            pick(template);
          } else if (event.key === 'Escape') {
            event.preventDefault();
            setSlash(null);
          }
        }}
        onBlur={() => setSlash(null)}
        className={cn(
          'min-h-16 resize-none rounded-none border-0 bg-transparent px-2 py-1 text-base leading-relaxed focus-visible:ring-0 laptop:text-sm',
          tall ? 'laptop:min-h-96 laptop:max-h-sheet' : 'max-h-48 laptop:max-h-72',
        )}
        data-tall={tall ? '' : undefined}
        aria-describedby={internal ? 'composer-note-hint' : undefined}
        // Связь поля со списком "/" (план HDT1, И4): пока список открыт, поле combobox с aria-expanded, aria-controls и
        // активным пунктом; список закрыт: обычное поле с aria-autocomplete.
        {...templateFieldProps({
          internal,
          open: slash !== null && found.length > 0,
          listId: 'composer-templates',
          activeId: slash && found[active] ? `composer-templates-${found[active].shortcut}` : undefined,
        })}
      />
      {slash && <TemplatePicker id="composer-templates" items={found} active={active} label={labels.templates.list} empty={labels.templates.empty} onPick={pick} />}
      {fallbackNote && <p className="text-sm text-muted-foreground">{labels.templates.fallback}</p>}
      {internal && (
        <p id="composer-note-hint" className="px-2 text-xs text-secondary-foreground">
          {labels.noteHint}
        </p>
      )}
      {!internal && translate && <ReplyTranslationField number={number} body={body} labels={translate} onBlockedChange={setTranslationBlocked} />}
      {uploading && <span className="text-sm text-secondary-foreground">{labels.busy}</span>}
      <FilePicker
        accept={accept}
        maxFiles={maxFiles}
        labels={labels.files}
        onBusyChange={setUploading}
        presignExtra={extra}
        row={(attach) => (
          <div className="flex min-w-0 flex-wrap items-center gap-y-1">
            <div className="flex items-center text-secondary-foreground">
              <Button type="button" variant="ghost" size="icon" className="laptop:hidden" aria-label={labels.more} title={labels.more}
                aria-expanded={more} aria-controls="composer-extras" onClick={() => setMore((open) => !open)} data-composer-more="">
                <Paperclip aria-hidden className="size-5" />
              </Button>
              {templates.length > 0 && !internal && (
                <Button type="button" variant="ghost" size="icon" onClick={openTemplates} aria-label={labels.templates.open} title={labels.templates.open + ' (/)'} >
                  <Zap aria-hidden className="size-4" />
                </Button>
              )}
              {articles && (
                <Button type="button" variant="ghost" size="icon" onClick={openArticles} aria-haspopup="dialog" data-article-open="" aria-label={articles.labels.open} title={articles.labels.open + ' (?)'}>
                  <BookOpen aria-hidden className="size-4" />
                </Button>
              )}
              {transfer && !internal && (
                <Button type="button" variant="ghost" size="icon" className="max-laptop:hidden" aria-haspopup="dialog" onClick={() => window.dispatchEvent(new Event(TRANSFER_OPEN))}
                  data-composer-transfer="" aria-label={transfer} title={transfer}>
                  <Forward aria-hidden className="size-4" />
                </Button>
              )}
            </div>
            <div id="composer-extras" className={cn('flex min-w-0 flex-wrap items-center gap-x-2 max-laptop:order-last max-laptop:w-full laptop:contents', !more && 'max-laptop:hidden')} data-composer-extras="">
              {attach}
              {!internal && (
                <label className="inline-flex min-h-control items-center gap-2 text-sm">
                  <Checkbox name="waitForClient" />
                  {labels.waitForClient}
                </label>
              )}
              {!internal && channels && channels.options.length > 0 && (
                <div className="order-last mt-1 w-full border-t border-border pt-2">
                  <div className="flex flex-wrap items-center gap-3">
                    <Label htmlFor="composer-channel">{labels.channel.field}</Label>
                    <Select
                      id="composer-channel"
                      name="channelThreadId"
                      className="max-w-full w-auto"
                      value={channelThreadId}
                      onChange={(event) => setChannelThreadId(event.target.value)}
                      data-channel-select=""
                      aria-describedby={windowNote ? 'composer-channel-hint composer-window-note' : 'composer-channel-hint'}
                    >
                      <option value="">{labels.channel.portalOnly}</option>
                      {channels.options.map((option) => (
                        <option key={option.threadId} value={option.threadId} disabled={!option.available}>
                          {option.available || !option.reason ? option.label : `${option.label}: ${option.reason}`}
                        </option>
                      ))}
                    </Select>
                    <span id="composer-channel-hint" className="text-sm text-muted-foreground">
                      {labels.channel.portalAlways}
                    </span>
                    {/* WhatsApp (веха C5, CH-32): остаток суточного окна или что уйдёт после его закрытия. */}
                    {windowNote && (
                      <span id="composer-window-note" className="text-sm text-secondary-foreground" data-window-note="" aria-live="polite">
                        {windowNote}
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>
            <div className="ms-auto inline-flex items-center ps-1">
              <SubmitButton className="px-3 laptop:rounded-e-none" disabled={pending || uploading || blocked}>
                {internal ? <LockKeyhole aria-hidden className="size-4" /> : <SendHorizontal aria-hidden className="size-4" />}
                {internal ? labels.saveNote : labels.send}
              </SubmitButton>
              <details className="relative max-laptop:hidden" ref={optionsRef} data-send-options="">
                <DisclosureSummary
                  aria-label={internal ? labels.noteOptions : labels.sendOptions}
                  title={internal ? labels.noteOptions : labels.sendOptions}
                  className="w-9 justify-center rounded-s-none border-s border-primary-foreground/40 bg-primary text-primary-foreground hover:bg-primary-hover focus-visible:ring-offset-2"
                />
                <div className="absolute end-0 bottom-full z-dropdown mb-2 flex w-max flex-col gap-1 rounded-control border border-border bg-card p-1 shadow-card">
                  <SubmitButton ref={nextRef} name="next" value="1" variant="ghost" className="justify-start" disabled={pending || uploading || blocked}>
                    <ArrowRight aria-hidden className="size-4" />
                    {internal ? labels.saveNoteNext : labels.sendNext}
                  </SubmitButton>
                  {resolve && !internal && (
                    <Button type="button" variant="ghost" className="justify-start" disabled={!canSend} aria-haspopup="dialog"
                      onClick={() => setResolveOpen(true)} data-composer-resolve="">
                      <CheckCheck aria-hidden className="size-4" />
                      {resolve.labels.open}
                    </Button>
                  )}
                </div>
              </details>
            </div>
          </div>
        )}
      />
      {resolve && !internal && (
        // Поля окна относятся к форме ответа атрибутом form: окно рисуется поверх страницы, вне самой формы.
        <Dialog open={resolveOpen} onOpenChange={setResolveOpen}>
          <DialogContent closeLabel={resolve.labels.close} data-resolve-reply="">
            <DialogTitle>{resolve.labels.title}</DialogTitle>
            <DialogDescription>{resolve.labels.text}</DialogDescription>
            <div className="mt-4 flex flex-col gap-2">
              <Label htmlFor={`${formId}-resolution`}>{resolve.labels.resolution}</Label>
              <Select id={`${formId}-resolution`} form={formId} name="resolution" defaultValue="" required>
                <option value="" disabled>
                  {resolve.labels.resolutionHint}
                </option>
                {resolve.resolutions.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </Select>
              <Label htmlFor={`${formId}-version`}>{resolve.labels.version}</Label>
              <Input id={`${formId}-version`} form={formId} name="resolutionVersion" maxLength={50} placeholder="5.12.3" />
            </div>
            <div className="mt-4 flex flex-wrap justify-end gap-3">
              <Button type="button" variant="secondary" onClick={() => setResolveOpen(false)}>
                {resolve.labels.cancel}
              </Button>
              <SubmitButton form={formId} name="resolve" value="1" disabled={!canSend}>
                {resolve.labels.submit}
              </SubmitButton>
            </div>
          </DialogContent>
        </Dialog>
      )}
      {articles && pickerLoaded && (
        <ArticlePicker open={picker.open} onOpenChange={closeArticles} number={number} locale={articles.locale} labels={articles.labels} onInsert={insertArticle} />
      )}
      {labels.confirm && (
        <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
          <DialogContent closeLabel={labels.confirm.close} data-reply-confirm="">
            <DialogTitle>{labels.confirm.title}</DialogTitle>
            <DialogDescription>{labels.confirm.text}</DialogDescription>
            <div className="mt-4 flex flex-wrap justify-end gap-3">
              <Button type="button" variant="secondary" onClick={() => setConfirmOpen(false)}>
                {labels.confirm.cancel}
              </Button>
              <Button
                type="button"
                autoFocus
                onClick={() => {
                  confirmed.current = true;
                  setConfirmOpen(false);
                  formRef.current?.requestSubmit(submitter.current ?? undefined);
                }}
              >
                {labels.confirm.send}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </form>
  );
}
