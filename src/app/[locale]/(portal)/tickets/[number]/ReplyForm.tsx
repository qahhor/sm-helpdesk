'use client';

import { ChatTools, type ChatToolsLabels } from '../../chat/ChatTools';
import { Send } from 'lucide-react';
import { useActionState, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Link } from '@/i18n/navigation';
import { Button } from '@/ui/components/button';
import { FilePicker, type FilePickerLabels } from '@/ui/components/file-picker';
import { FormError, revealError } from '@/ui/components/FormError';
import { Label } from '@/ui/components/label';
import { Textarea } from '@/ui/components/textarea';
import { browserDrafts, browserSession, clearDraft, type Draft, draftKey, forgetSent, rememberSent, saveDraft, useDraft } from '@/ui/drafts';
import { useTypedBeforeHydration } from '@/ui/typed-early';
import { replyAction, type ReplyState } from './actions';
import { useChatTyping } from '@/ui/chat/ChatBar';
import { portalRequest } from '@/ui/chat/PortalChatBar';
import { handOverUnsent, UnsentNotice, type UnsentLabels, useUnsent } from '@/ui/chat/unsent';
import { responseOutcome, unsentVisible } from '@/ui/realtime/send-queue';

// Ответ клиента (FR-TK-08): текст с файлами, черновик на устройстве (UX-C-02), ошибка без потери текста (UX-C-10).
// Живой чат (веха C7, поток Д): ответ уходит запросом POST /api/chat/messages с ключом клиента, а не формой. Сбой
// связи или портала: текст остаётся в поле с пометкой "не отправлено" и уходит сам, когда связь вернётся; сервер
// повтор с тем же ключом узнаёт и второго сообщения не пишет.

export type ReplyLabels = {
  reply: string;
  placeholder: string;
  restored: string;
  addQuestion: string;
  shortcut: string;
  emptyReply: string;
  send: string;
  /** "Отправляем ответ..." на время отправки (UX6, К5). */
  sending: string;
  busy: string;
  errors: Record<string, string>;
  files: FilePickerLabels;
  chatTools?: Pick<ChatToolsLabels, 'removeFailed' | 'keepOpen'>;
  /** Пометка "не отправлено" в живом чате. */
  unsent?: UnsentLabels & { newRequest: string };
};

const INITIAL: ReplyState = { error: null };

function refusedCode(refused: { status: number; code: string | null }): string {
  if (refused.status === 401) return 'unauthenticated';
  if (refused.status === 413) return 'too_large';
  return refused.code ?? (refused.status === 403 ? 'forbidden' : refused.status === 404 ? 'not_found' : 'invalid_input');
}

/** chat: живой чат (C3): ввод шлёт сигнал "клиент печатает". */
type ReplyProps = { userId: string; number: number; accept: string; maxFiles: number; labels: ReplyLabels; sent: boolean; chat?: boolean; initialBody?: string };

export function ReplyForm(props: ReplyProps) {
  const key = useMemo(() => draftKey(props.userId, `reply-${props.number}`), [props.userId, props.number]);
  // Ответ ушёл (страница открылась с ?done=replied): поле пустое, если на устройстве лежал именно отправленный текст.
  const { hydrated, draft } = useDraft(key, props.sent);
  // Поля пересоздаются только ради черновика и только если клиент ещё не начал печатать (план TQ1, задача В; решение
  // 0390, как форма нового обращения в решении 0228): набранное до загрузки скриптов не стирается.
  const [typedEarly, setTypedEarly] = useState(false);
  const onEarlyInput = () => setTypedEarly(true);
  const restored = hydrated && !typedEarly && draft !== null;
  return (
    <Fields
      key={`${restored ? 'client' : 'server'}-${props.sent}`}
      {...props}
      draftKey={key}
      hydrated={hydrated}
      draft={restored ? draft : null}
      onEarlyInput={onEarlyInput}
    />
  );
}

function Fields({
  userId,
  number,
  accept,
  maxFiles,
  labels,
  chat = false,
  initialBody = '',
  draftKey: key,
  hydrated,
  draft,
  onEarlyInput,
}: ReplyProps & { draftKey: string; hydrated: boolean; draft: Draft | null; onEarlyInput: () => void }) {
  const router = useRouter();
  const typing = useChatTyping(portalRequest, chat);
  const [state, action, pending] = useActionState(replyAction, INITIAL);
  // Вопрос с главной в уже открытом чате. Существующий ответ не заменяем и ничего не отправляем.
  const [body, setBody] = useState(draft?.body ?? initialBody);
  const [question, setQuestion] = useState(draft?.body && draft.body !== initialBody ? initialBody : '');
  useEffect(() => {
    if (!hydrated || !initialBody) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has('fromChat')) return;
    url.searchParams.delete('fromChat');
    window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  }, [hydrated, initialBody]);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  useTypedBeforeHydration(fieldRef, !hydrated, (typed) => {
    setBody(typed);
    onEarlyInput();
  });
  const [empty, setEmpty] = useState(false);
  const [restored, setRestored] = useState(Boolean(draft?.body));
  const [uploading, setUploading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [pickerKey, setPickerKey] = useState(0);
  // Файлы сообщения живого чата: только в памяти страницы, на устройство уходит один текст (решение 0277).
  const files = useRef<string[]>([]);
  const queue = useUnsent({
    scope: `${userId}:chat-${number}`,
    enabled: chat && hydrated,
    send: async ({ key: clientKey, body: text }) =>
      responseOutcome(
        await portalRequest('/api/chat/messages', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ number, body: text, attachmentIds: files.current, clientKey }),
        }).catch(() => null),
      ),
    onSent: (message) => {
      setQuestion('');
      files.current = [];
      setPickerKey((k) => k + 1);
      setBody((current) => (current === message.body ? '' : current));
      router.refresh();
    },
    onRestore: (text) => setBody((current) => (current.trim() === '' ? text : current)),
  });

  useEffect(() => {
    if (!hydrated) return;
    if (body.trim() === '') clearDraft(browserDrafts(), key);
    else saveDraft(browserDrafts(), key, { body });
  }, [hydrated, key, body, state]);
  useEffect(() => {
    if (state.error) forgetSent(browserSession(), key);
  }, [state, key]);

  const refused = chat ? queue.state.refused : null;
  // Отказ живого чата своим текстом (проверка C7, И3): истёк вход (текст на устройстве ждёт входа), нет прав, нет
  // обращения, слишком большое сообщение; "Проверьте поля формы" только для отказа по данным.
  const code = state.error ?? (refused ? refusedCode(refused) : null);
  const error = code ? (labels.errors[code] ?? labels.errors.invalid_input) : null;
  const chatBusy = chat && queue.state.phase === 'sending';
  // Приёмы формы создания (M10; UX6, К5): на время отправки статус словами и занятая кнопка, повторное нажатие не
  // уходит; после ответа сервера с ошибкой фокус на сообщении. В живом чате занятость берётся из очереди сообщений.
  const busy = pending || chatBusy;
  const queued = chat && unsentVisible(queue.state);
  const errorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.error) revealError(errorRef.current);
  }, [state]);
  return (
    <form
      action={action}
      onSubmit={(event) => {
        if (hydrated && !fieldRef.current?.value.trim()) {
          event.preventDefault();
          setEmpty(true);
          revealError(fieldRef.current);
          return;
        }
        if (failed || queued) {
          event.preventDefault();
          return;
        }
        if (!chat) {
          if (pending || uploading) {
            event.preventDefault();
            return;
          }
          rememberSent(browserSession(), key, { body });
          return;
        }
        event.preventDefault();
        if (body.trim() === '' || chatBusy || uploading) return;
        files.current = new FormData(event.currentTarget).getAll('attachmentIds').map(String);
        queue.submit(body);
      }}
      className="flex min-w-0 flex-col gap-2 rounded-card bg-card p-3 shadow-hairline tablet:p-4"
      noValidate
      data-ready={hydrated ? '' : undefined}
    >
      <input type="hidden" name="number" value={number} />
      {error && <FormError ref={errorRef}>{error}</FormError>}
      <div className="flex flex-wrap items-center justify-between gap-1">
        <Label htmlFor="field-body" data-required="" className="font-semibold">{labels.reply}</Label>
        {restored && body && <span role="status" className="text-caption text-link">{labels.restored}</span>}
      </div>
      <Textarea
        id="field-body"
        name="body"
        required
        readOnly={Boolean(labels.chatTools && busy)}
        maxLength={20000}
        placeholder={labels.placeholder}
        value={body}
        ref={fieldRef}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.nativeEvent.isComposing) return;
          event.preventDefault();
          if (!event.repeat && !busy && !uploading) event.currentTarget.form?.requestSubmit();
        }}
        onChange={(event) => {
          setEmpty(false);
          setRestored(false);
          setBody(event.target.value);
          if (!hydrated) onEarlyInput();
          typing();
          // Текст изменён после сбоя: это уже другое сообщение, само оно не уйдёт.
          if (queue.state.refused || (queue.state.unsent && event.target.value !== queue.state.unsent.body)) queue.drop();
        }}
        className={labels.chatTools ? 'min-h-16 max-h-48 scroll-mt-28' : 'min-h-24 scroll-mt-28'}
        aria-keyshortcuts="Control+Enter Meta+Enter"
        aria-invalid={empty || error ? true : undefined}
        aria-describedby={empty ? 'field-body-empty' : chat && unsentVisible(queue.state) ? 'field-body-unsent' : undefined}
      />
      {empty && <p role="alert" id="field-body-empty" className="text-sm text-destructive-on-bg">{labels.emptyReply}</p>}
      {question && (
        <Button
          type="button"
          variant="secondary"
          className="h-auto min-h-control whitespace-normal py-2 tablet:self-start"
          disabled={busy || body.length + question.length + 1 > 20000}
          onClick={() => {
            setBody(body.trim() ? `${body}\n${question}` : question);
            setQuestion('');
            setEmpty(false);
            setRestored(false);
            if (queue.state.unsent) queue.drop();
            fieldRef.current?.focus();
          }}
        >
          {labels.addQuestion}
        </Button>
      )}
      {chat && labels.unsent && (
        <UnsentNotice
          id="field-body-unsent"
          state={queue.state}
          labels={labels.unsent}
          onRetry={queue.retry}
          onResume={queue.resume}
          fallback={
            // Текст уходит в черновик нового обращения, очередь снимается (проверка C7, И2).
            <Link href="/tickets/new" className="text-link underline underline-offset-2" onClick={() => handOverUnsent(queue, draftKey(userId, 'new-ticket'))}>
              {labels.unsent.newRequest}
            </Link>
          }
        />
      )}
      {labels.chatTools ? (
        <ChatTools key={pickerKey} accept={accept} maxFiles={maxFiles} labels={{ ...labels, ...labels.chatTools }}
          busy={busy} empty={!body.trim()} queued={queued} uploading={uploading} failed={failed}
          onUploading={setUploading} onFailed={setFailed} onFilesEdited={refused ? queue.drop : undefined} />
      ) : (
        <>
          <FilePicker
            key={pickerKey}
            accept={accept}
            maxFiles={maxFiles}
            labels={labels.files}
            onBusyChange={setUploading}
            rowLabel
            row={(attach) => (
              <div className="flex flex-wrap items-center justify-between gap-2">
                {attach}
                <div className="ms-auto flex flex-wrap items-center justify-end gap-3">
                  <span className="hidden text-caption text-muted-foreground laptop:block">{labels.shortcut}</span>
                  <Button type="submit" disabled={busy || uploading} aria-busy={busy || undefined}>
                    <Send aria-hidden className="hidden size-4 tablet:block" />
                    {labels.send}
                  </Button>
                </div>
              </div>
            )}
          />
          <p role="status" className="break-words text-sm text-muted-foreground empty:sr-only">
            {uploading ? labels.busy : busy ? labels.sending : ''}
          </p>
        </>
      )}
    </form>
  );
}
