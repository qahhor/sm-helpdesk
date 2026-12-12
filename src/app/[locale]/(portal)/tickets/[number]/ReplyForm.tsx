'use client';

import { useActionState, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Link } from '@/i18n/navigation';
import { Button } from '@/ui/components/button';
import { FilePicker, type FilePickerLabels } from '@/ui/components/file-picker';
import { FormError, revealError } from '@/ui/components/FormError';
import { Label } from '@/ui/components/label';
import { Textarea } from '@/ui/components/textarea';
import { browserDrafts, browserSession, clearDraft, type Draft, draftKey, forgetSent, rememberSent, saveDraft, useDraft, useTypedBeforeHydration } from '@/ui/drafts';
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
  send: string;
  /** "Отправляем ответ..." на время отправки (UX6, К5). */
  sending: string;
  busy: string;
  errors: Record<string, string>;
  files: FilePickerLabels;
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
type ReplyProps = { userId: string; number: number; accept: string; maxFiles: number; labels: ReplyLabels; sent: boolean; chat?: boolean };

export function ReplyForm(props: ReplyProps) {
  const key = useMemo(() => draftKey(props.userId, `reply-${props.number}`), [props.userId, props.number]);
  // Ответ ушёл (страница открылась с ?done=replied): поле пустое, если на устройстве лежал именно отправленный текст.
  const { hydrated, draft } = useDraft(key, props.sent);
  // Поля пересоздаются только ради черновика и только если клиент ещё не начал печатать (план TQ1, задача В; решение
  // 0390, как форма нового обращения в решении 0228): набранное до загрузки скриптов не стирается.
  const [typedEarly, setTypedEarly] = useState(false);
  const onEarlyInput = useCallback(() => setTypedEarly(true), []);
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
  draftKey: key,
  hydrated,
  draft,
  onEarlyInput,
}: ReplyProps & { draftKey: string; hydrated: boolean; draft: Draft | null; onEarlyInput: () => void }) {
  const router = useRouter();
  const typing = useChatTyping(portalRequest, chat);
  const [state, action, pending] = useActionState(replyAction, INITIAL);
  const [body, setBody] = useState(draft?.body ?? '');
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  useTypedBeforeHydration(
    fieldRef,
    !hydrated,
    useCallback(
      (typed: string) => {
        setBody(typed);
        onEarlyInput();
      },
      [onEarlyInput],
    ),
  );
  const [uploading, setUploading] = useState(false);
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
  const errorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.error) revealError(errorRef.current);
  }, [state]);
  return (
    <form
      action={action}
      onSubmit={(event) => {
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
      className="flex flex-col gap-3"
      noValidate
      data-ready={hydrated ? '' : undefined}
    >
      <input type="hidden" name="number" value={number} />
      {error && <FormError ref={errorRef}>{error}</FormError>}
      <Label htmlFor="field-body">{labels.reply}</Label>
      <Textarea
        id="field-body"
        name="body"
        required
        maxLength={20000}
        placeholder={labels.placeholder}
        value={body}
        ref={fieldRef}
        onChange={(event) => {
          setBody(event.target.value);
          if (!hydrated) onEarlyInput();
          typing();
          // Текст изменён после сбоя: это уже другое сообщение, само оно не уйдёт.
          if (queue.state.unsent && event.target.value !== queue.state.unsent.body) queue.drop();
        }}
        className="min-h-24"
        aria-invalid={error ? true : undefined}
        aria-describedby={chat && unsentVisible(queue.state) ? 'field-body-unsent' : undefined}
      />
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
      <FilePicker key={pickerKey} accept={accept} maxFiles={maxFiles} labels={labels.files} onBusyChange={setUploading} />
      {uploading && <p className="text-sm text-muted-foreground">{labels.busy}</p>}
      <div className="flex flex-col items-end">
        <Button type="submit" disabled={busy || uploading} aria-busy={busy || undefined}>
          {labels.send}
        </Button>
        <p role="status" className="break-words text-sm text-muted-foreground">
          {busy ? labels.sending : ''}
        </p>
      </div>
    </form>
  );
}
