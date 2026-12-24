'use client';

import { ArrowRight, BookOpen, CheckCheck, Ellipsis, Forward, LockKeyhole, Maximize2, Minimize2, Paperclip, Reply, SendHorizontal, Zap } from 'lucide-react';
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
import type { MentionPick } from '@/lib/mentions';
import { cn } from '@/ui/cn';
import { type ComposerState, saveDraftAction, staffMessageAction } from './actions';
import type { ArticlePickerLabels } from './ArticlePicker';
import { ChangedWarning, type ChangedLabels } from './ChangedWarning';
import { type DraftState, saveDraftOutcome, templateFieldProps } from './composer-field';
import { editMentions, insertMention, mentionQuery, type MentionPerson, type MentionQuery, rankMentions } from './composer-mentions';
import { MentionPicker, type MentionOptions } from './MentionPicker';
import { needsNoteReview } from './workspace';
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
  review: { title: string; text: string; accept: string; cancel: string; close: string; files: string; recipient: string };
  /** Кнопка телефона: файлы, канал и "ждём клиента" (ниже 1024 px свёрнуты; план CMP1-2, решение 0351). */
  more: string;
  /** Подтверждение ответа клиенту (план U2, шаг U2-4г; лист UX, решение владельца 12.12.2026). */
  /** null: без подтверждения (живой чат сайта, где ответы идут репликами разговора). */
  confirm: { title: string; text: string; send: string; cancel: string; close: string } | null;
  errors: Record<string, string>;
  changed: ChangedLabels;
  files: FilePickerLabels;
  templates: { open: string; list: string; empty: string; fallback: string; untranslated: string };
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
  chat?: { write: string; files: string; more: string; leave: string; uploadError: string };
  number: number;
  version: string;
  draft: { body: string; internal: boolean; mentionPicks?: MentionPick[] } | null;
  mentions?: MentionOptions;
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

export function Composer({ number, version, chat, draft, accept, maxFiles, templates, mentions, queue, sort, channels, translate, articles, resolve, transfer, labels }: Props) {
  const formId = useId();
  const [resolveOpen, setResolveOpen] = useState(false);
  const router = useRouter();
  const [state, action, pending] = useActionState(staffMessageAction, INITIAL);
  const [internal, setInternal] = useState(draft?.internal ?? false);
  const [body, setBody] = useState(draft?.body ?? '');
  const [picks, setPicks] = useState<MentionPick[]>(draft?.mentionPicks ?? []);
  const [mention, setMention] = useState<MentionQuery | null>(null);
  const people = useMemo(() => internal && mentions && mention ? rankMentions(mentions.people, mention.query) : [], [internal, mention, mentions]);
  const currentDraft = useMemo(() => ({ number, body, internal, mentionPicks: internal ? picks : [] }), [number, body, internal, picks]);
  const [failedUpload, setFailedUpload] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [attachments, setAttachments] = useState<string[]>([]);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [preview, setPreview] = useState('');
  // Перевод есть, но не проверен, пуст или текст изменён после перевода: ответ не уходит (CMP1-1, часть В).
  const [translationBlocked, setTranslationBlocked] = useState(false);
  // Страница ожила (скрипты загружены): по отметке data-ready браузерные тесты ждут готовности формы.
  const ready = useSyncExternalStore(noop, () => true, () => false);
  const [saved, setSaved] = useState<DraftState>('idle');
  const saving = useRef<typeof currentDraft | null>(null);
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

  // Текст может измениться и без ввода с клавиатуры, например при вставке статьи.
  const edit = useCallback((value: string, caret: number, suggest = false) => {
    const updated = editMentions(body, value, caret, picks);
    setPicks(updated);
    setBody(value);
    setMention(internal && mentions && suggest ? mentionQuery(value, caret, updated) : null);
  }, [body, internal, mentions, picks]);

  const onBodyChange = (value: string, caret: number, composing = false) => {
    // Окно открывает только набранный знак, а не удаление текста перед ним.
    const question = articles && value.length > body.length ? questionTrigger(value, caret) : null;
    if (question !== null) {
      setPickerLoaded(true);
      setPicker({ open: true, at: question, caret });
    }
    edit(value, caret, question === null && !composing);
    const next = internal ? null : slashQuery(value, caret);
    setSlash(next);
    if (internal || next?.query !== slash?.query) setActive(0);
    // reply: публичный ответ, а не заметка: клиенту живого чата "поддержка печатает" (C3, решение 11).
    window.dispatchEvent(new CustomEvent(TYPING_EVENT, { detail: { reply: !internal } }));
  };

  const pickPerson = (person: MentionPerson) => {
    const el = field.current;
    if (!internal || !mention || !el || el.selectionStart !== mention.end || el.selectionEnd !== mention.end) return;
    const next = insertMention(body, mention, person, picks);
    if (el.maxLength > 0 && next.body.length > el.maxLength) return;
    setBody(next.body);
    setPicks(next.picks);
    setMention(null);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(next.caret, next.caret);
    });
  };

  /** Вставить шаблон вместо набранного "/код": текст на языке обращения, агент правит его дальше. */
  const pick = (template: PickerTemplate) => {
    const el = field.current;
    if (!slash || !el) return;
    const caret = el.selectionStart ?? body.length;
    const next = `${body.slice(0, slash.start)}${template.text}${body.slice(caret)}`;
    const at = slash.start + template.text.length;
    edit(next, at);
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
    edit(`${body.slice(0, start)}${text}${body.slice(end)}`, start + text.length);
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

  // Файлы принадлежат текущему диалогу. Проверяем переход до автосохранения текста в рабочей области.
  const hasFiles = uploading || failedUpload || attachments.length > 0;
  useEffect(() => {
    if (!chat || !hasFiles) return;
    const check = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
      if (!link || link.target || link.hasAttribute('download') || link.pathname === location.pathname) return;
      if (!link.hasAttribute('data-dialog-number') && !link.pathname.endsWith('/agent/chats')) return;
      if (pending || !window.confirm(chat.leave)) event.preventDefault();
    };
    document.addEventListener('click', check, true);
    return () => document.removeEventListener('click', check, true);
  }, [chat, hasFiles, pending]);

  // Черновик через секунду после последнего ввода. Первый показ ничего не сохраняет.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setSaved('idle');
    saving.current = currentDraft;
    let current = true;
    let inFlight: Promise<'saved' | 'failed'> | undefined;
    const save = () => {
      if (inFlight) return inFlight;
      saving.current = null;
      inFlight = saveDraftOutcome(() => saveDraftAction(currentDraft)).then((result) => {
        if (current) {
          setSaved(result);
          if (result === 'failed') saving.current = currentDraft;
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
  }, [currentDraft, router]);

  // Уход со страницы: несохранённый черновик уходит сразу.
  useEffect(() => {
    const flush = () => {
      if (document.visibilityState !== 'hidden' || !saving.current) return;
      const pendingDraft = saving.current;
      saving.current = null;
      void saveDraftAction(pendingDraft);
    };
    document.addEventListener('visibilitychange', flush);
    return () => document.removeEventListener('visibilitychange', flush);
  }, []);

  /** Показать изменения: текст сохраняется в черновик, страница перечитывается. */
  const showChanges = async () => {
    saving.current = null;
    await saveDraftAction(currentDraft).catch(() => undefined);
    router.refresh();
  };

  // Перечитывание страницы по кнопке "Показать" (веха C0): текст ответа сначала уходит в черновик, поле его вернёт.
  useEffect(() => {
    const onBefore = (event: Event) => {
      const detail = (event as CustomEvent<BeforeRefreshDetail>).detail;
      window.clearTimeout(timer.current);
      saving.current = null;
      detail.wait.push(saveDraftAction(currentDraft).catch(() => undefined));
    };
    window.addEventListener(LIVE_BEFORE_REFRESH, onBefore);
    return () => window.removeEventListener(LIVE_BEFORE_REFRESH, onBefore);
  }, [currentDraft]);

  const changeMode = useCallback((note: boolean, focus: boolean) => {
    if (pending || reviewOpen || confirmOpen || resolveOpen) return;
    if (needsNoteReview(internal, note, body, attachments.length, uploading)) {
      setReviewOpen(true);
      return;
    }
    setSlash(null);
    setMention(null);
    setInternal(note);
    if (focus) requestAnimationFrame(() => field.current?.focus());
  }, [attachments.length, body, confirmOpen, internal, pending, resolveOpen, reviewOpen, uploading]);

  // Клавиши R и N и вставка шаблона из палитры (UX-A-02, UX-A-17).
  useEffect(() => {
    const onFocus = (event: Event) => {
      changeMode((event as CustomEvent<string>).detail === 'note', true);
    };
    const onInsert = (event: Event) => {
      const { text, fallback } = (event as CustomEvent<{ text: string; fallback: boolean }>).detail;
      const el = field.current;
      const caret = el?.selectionStart ?? body.length;
      edit(`${body.slice(0, caret)}${text}${body.slice(caret)}`, caret + text.length);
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
  }, [body, changeMode, edit]);
  // Ctrl+Enter отправляет, Ctrl+Shift+Enter отправляет и открывает следующее обращение очереди (FR-AG-17).
  const blocked = (chat && failedUpload) || reviewOpen || (!internal && translationBlocked);
  const canSend = body.trim() !== '' && !pending && !uploading && !blocked;
  useHotkey('form.complete', useCallback(() => formRef.current?.requestSubmit(), []), canSend);
  useHotkey('reply.sendNext', useCallback(() => formRef.current?.requestSubmit(nextRef.current), []), canSend);

  const error = state.status === 'error' ? (labels.errors[state.code] ?? labels.errors.other) : null;
  const submitLabel = internal ? labels.saveNote : labels.send;
  const fieldLabel = internal ? labels.noteField : labels.replyField;
  return (
    <form
      ref={formRef}
      id={formId}
      action={action}
      // Отправка отменяет отложенное сохранение черновика: иначе оно вернуло бы уже отправленный текст (FR-AG-21).
      onSubmit={(event) => {
        if (chat && (failedUpload || uploading || pending)) {
          event.preventDefault();
          return;
        }
        // "Отправить всё равно" после предупреждения об изменениях: сотрудник уже подтвердил ответ, второго окна нет.
        const by = (event.nativeEvent as SubmitEvent).submitter;
        // "Отправить и решить": окно итога уже спросило, второго подтверждения нет.
        if (by?.getAttribute('name') === 'resolve') setResolveOpen(false);
        else if (!internal && labels.confirm && !confirmed.current && by?.getAttribute('name') !== 'acceptVersion') {
          event.preventDefault();
          submitter.current = by;
          const translation = event.currentTarget.elements.namedItem('translatedBody');
          setPreview(translation instanceof HTMLTextAreaElement ? translation.value : body);
          setConfirmOpen(true);
          return;
        }
        confirmed.current = false;
        window.clearTimeout(timer.current);
        saving.current = null;
      }}
      aria-label={labels.form}
      className={cn(
        'flex min-w-0 flex-col gap-1 rounded-card border p-2 shadow-field has-[textarea:focus]:ring-2 has-[textarea:focus]:ring-ring/30',
        internal ? 'border-warning bg-warning-bg' : 'border-input bg-card has-[textarea:focus]:border-ring',
      )}
      data-mode={internal ? 'note' : 'reply'}
      data-ready={ready ? '' : undefined}
      // Пока сотрудник работает с полем (текст, заметка, канал не по умолчанию, файлы в data-live-scope), страница
      // не перечитывается сама по сигналу потока (веха C0): появляется плашка.
      data-live-dirty={(chat && hasFiles) || body.trim() !== '' || internal || channelThreadId !== (channels?.defaultThreadId ?? '') ? '' : undefined}
      data-live-scope=""
    >
      <input type="hidden" name="number" value={number} />
      <input type="hidden" name="seenVersion" value={version} />
      <input type="hidden" name="internal" value={internal ? '1' : '0'} />
      {internal && picks.map((pick) => <input key={pick.index} type="hidden" name="mentionPicks" value={JSON.stringify(pick)} />)}
      <input type="hidden" name="queue" value={queue} />
      <input type="hidden" name="sort" value={sort} />
      {/* Подпись активного режима одновременно подписывает поле. Радиокнопки управляются стрелками и R/N. */}
      <div className="flex flex-wrap items-center gap-x-1">
        <fieldset className="flex min-w-0 max-w-full items-stretch gap-0.5 rounded-control bg-card-soft p-0.5 max-tablet:flex-1">
          <legend className="sr-only">{labels.mode}</legend>
          {([['reply', labels.modeReply, Reply], ['note', labels.modeNote, LockKeyhole]] as const).map(([value, label, Icon]) => {
            const selected = internal === (value === 'note');
            return (
              <span
                key={value}
                className={cn(
                  'relative inline-flex min-h-control-small min-w-0 items-center justify-center gap-1.5 rounded-control px-2 text-center text-xs font-medium max-tablet:flex-1 tablet:text-sm',
                  'has-[:focus-visible]:rounded-control has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
                  selected ? (internal ? 'bg-warning-bg text-foreground ring-1 ring-inset ring-warning' : 'bg-selected text-selected-foreground ring-1 ring-inset ring-primary') : 'text-secondary-foreground hover:bg-accent',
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
                  onChange={() => changeMode(value === 'note', false)}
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
      {!internal && (
        <span className="truncate px-2 text-xs font-medium text-secondary-foreground" data-reply-to="" title={labels.review.recipient}>{labels.review.recipient}</span>
      )}
      <Label htmlFor="composer-body" className="sr-only">
        {fieldLabel}
      </Label>
      {internal && mentions && picks.length > 0 && <p role="status" className="text-sm text-muted-foreground">
        {mentions.list} · {picks.map(pick => {
          const person = mentions.people.find(p => p.userId === pick.userId);
          return person ? person.name + ' (' + person.detail + ')' : mentions.empty;
        }).join(', ')}
      </p>}
      {internal && mention && mentions && <MentionPicker id="composer-mentions" labels={mentions} items={people} active={active} onPick={pickPerson} />}
      <Textarea
        id="composer-body"
        placeholder={internal ? labels.notePlaceholder : chat?.write ?? labels.replyPlaceholder}
        name="body"
        required
        maxLength={20000}
        ref={field}
        value={body}
        onChange={(event) => onBodyChange(event.target.value, event.target.selectionStart, (event.nativeEvent as InputEvent).isComposing)}
        onCompositionEnd={(event) => {
          if (internal && mentions) setMention(mentionQuery(event.currentTarget.value, event.currentTarget.selectionStart, picks));
        }}
        onSelect={({ currentTarget }) => {
          if (mention && (currentTarget.selectionStart !== mention.end || currentTarget.selectionEnd !== mention.end)) setMention(null);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (internal && mention) {
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              setMention(null);
            } else if (people.length && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                setActive((index) => (index + (event.key === 'ArrowDown' ? 1 : people.length - 1)) % people.length);
              } else if (event.key === 'Enter' && people[active]) {
                event.preventDefault();
                pickPerson(people[active]);
              }
            }
            return;
          }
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
        onBlur={() => {
          setSlash(null);
          setMention(null);
        }}
        className={cn(
          'min-h-14 resize-none rounded-control border-0 bg-transparent px-2 py-1 text-base leading-relaxed shadow-none focus-visible:ring-0 laptop:text-sm',
          tall ? 'laptop:min-h-96 laptop:max-h-sheet' : 'max-h-48 laptop:max-h-72',
        )}
        data-tall={tall ? '' : undefined}
        aria-describedby={internal ? 'composer-note-hint' : undefined}
        {...(people.length ? {
          role: 'combobox',
          'aria-expanded': true,
          'aria-autocomplete': 'list' as const,
          'aria-controls': 'composer-mentions',
          'aria-haspopup': 'listbox' as const,
          'aria-activedescendant': `composer-mentions-${active}`,
        } : {})}
        // Связь поля со списком "/" (план HDT1, И4): пока список открыт, поле combobox с aria-expanded, aria-controls и
        // активным пунктом; список закрыт: обычное поле с aria-autocomplete.
        {...templateFieldProps({
          internal,
          open: slash !== null && found.length > 0,
          listId: 'composer-templates',
          activeId: slash && found[active] ? `composer-templates-${found[active].shortcut}` : undefined,
        })}
      />
      {slash && <TemplatePicker id="composer-templates" items={found} active={active} label={labels.templates.list} empty={labels.templates.empty} untranslated={labels.templates.untranslated} onPick={pick} />}
      {fallbackNote && <p className="text-sm text-muted-foreground">{labels.templates.fallback}</p>}
      {internal && (
        <p id="composer-note-hint" className="flex items-start gap-1.5 px-2 text-xs font-medium text-foreground">
          <LockKeyhole aria-hidden className="size-3.5 shrink-0" />{labels.noteHint}
        </p>
      )}
      {!internal && translate && <ReplyTranslationField number={number} body={body} labels={translate} onBlockedChange={setTranslationBlocked} />}
      {uploading && <span className="text-sm text-secondary-foreground">{labels.busy}</span>}
      {chat && failedUpload && <p className="px-2 text-xs font-medium text-destructive-on-bg" role="alert">{chat.uploadError}</p>}
      {chat && attachments.length > 0 && <p className="px-2 text-xs text-secondary-foreground">{chat.files}</p>}
      <FilePicker
        dropOnForm={Boolean(chat)}
        locked={Boolean(chat && pending)}
        onFailedChange={chat ? setFailedUpload : undefined}
        accept={accept}
        maxFiles={maxFiles}
        labels={labels.files}
        onBusyChange={setUploading}
        onReadyChange={setAttachments}
        presignExtra={extra}
        row={(attach) => (
          <div className="flex min-w-0 flex-wrap items-center gap-y-1 border-t border-border pt-1">
            <div className="flex items-center text-secondary-foreground">
              {chat && (
                <span data-chat-attach="" className="inline-flex items-center rounded-control bg-selected text-selected-foreground">
                  {attach}
                  {attachments.length > 0 && <span className="pe-2 text-xs font-semibold tabular-nums max-tablet:sr-only" aria-live="polite">{attachments.length}</span>}
                </span>
              )}
              {(!chat || !internal) && <Button type="button" variant="ghost" size="icon" className="laptop:hidden aria-expanded:bg-selected aria-expanded:text-selected-foreground" aria-label={chat?.more ?? labels.more} title={chat?.more ?? labels.more}
                aria-expanded={more} aria-controls="composer-extras" onClick={() => setMore((open) => !open)} data-composer-more="">
                {chat ? <Ellipsis aria-hidden className="size-5" /> : <Paperclip aria-hidden className="size-5" />}
              </Button>}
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
            <div id="composer-extras" className={cn('flex min-w-0 flex-wrap items-center gap-x-2 max-laptop:order-last max-laptop:w-full max-laptop:rounded-control max-laptop:bg-card-soft max-laptop:p-1 laptop:contents', (!more || (chat && internal)) && 'max-laptop:hidden')} data-composer-extras="">
              {!chat && (
                <span className="me-2 inline-flex items-center rounded-control bg-selected text-selected-foreground">
                  {attach}
                  {attachments.length > 0 && <span className="pe-2 text-xs font-semibold tabular-nums" aria-live="polite">{attachments.length}</span>}
                </span>
              )}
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
              <SubmitButton className={cn('px-3 laptop:rounded-e-none', chat && 'rounded-e-none max-tablet:size-control max-tablet:p-0')} disabled={chat && ready ? !canSend : pending || uploading || blocked}>
                {internal ? <LockKeyhole aria-hidden className="size-4" /> : <SendHorizontal aria-hidden className="size-4" />}
                {chat ? <span className="max-tablet:sr-only">{submitLabel}</span> : submitLabel}
              </SubmitButton>
              <details className={cn('relative', !chat && 'max-laptop:hidden')} ref={optionsRef} data-send-options="">
                <DisclosureSummary
                  aria-label={internal ? labels.noteOptions : labels.sendOptions}
                  title={internal ? labels.noteOptions : labels.sendOptions}
                  className={cn('w-9 justify-center rounded-s-none border-s border-primary-foreground/40 bg-primary text-primary-foreground hover:bg-primary-hover focus-visible:ring-offset-2', chat && 'max-tablet:w-control')}
                />
                <div className={cn('absolute end-0 bottom-full z-dropdown mb-2 flex w-max flex-col gap-1 rounded-control border border-border bg-card p-1 shadow-card', chat && 'max-tablet:max-w-60 max-tablet:[&_button]:h-auto max-tablet:[&_button]:whitespace-normal')}>
                  <SubmitButton ref={nextRef} name="next" value="1" variant="ghost" className="justify-start" disabled={chat && ready ? !canSend : pending || uploading || blocked}>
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
      <Dialog open={reviewOpen} onOpenChange={setReviewOpen}>
        <DialogContent closeLabel={labels.review.close} data-note-review="" onCloseAutoFocus={(event) => {
          event.preventDefault();
          field.current?.focus();
        }}>
          <DialogTitle>{labels.review.title}</DialogTitle>
          <DialogDescription>{labels.review.text}</DialogDescription>
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <Button type="button" variant="secondary" autoFocus onClick={() => setReviewOpen(false)}>{labels.review.cancel}</Button>
            <Button type="button" disabled={uploading} onClick={() => {
              setReviewOpen(false);
              setInternal(false);
            }}>{labels.review.accept}</Button>
          </div>
        </DialogContent>
      </Dialog>
      {labels.confirm && (
        <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
          <DialogContent closeLabel={labels.confirm.close} data-reply-confirm="">
            <DialogTitle>{labels.confirm.title}</DialogTitle>
            <DialogDescription>{labels.confirm.text}</DialogDescription>
            <div className="mt-3 max-h-48 overflow-y-auto rounded-control bg-card-soft p-3 text-sm whitespace-pre-wrap wrap-anywhere" data-reply-preview="">{preview}</div>
            {attachments.length > 0 && (
              <p className="mt-2 flex items-center gap-1.5 text-sm font-medium" data-reply-files="">
                <Paperclip aria-hidden className="size-4" />{labels.review.files} · {attachments.length}
              </p>
            )}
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
