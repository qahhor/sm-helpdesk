'use client';

import { SendHorizontal } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link } from '@/i18n/navigation';
import { useRouter } from 'next/navigation';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Label } from '@/ui/components/label';
import { Textarea } from '@/ui/components/textarea';
import { handOverUnsent, UnsentNotice, type UnsentLabels, useUnsent } from '@/ui/chat/unsent';
import { draftKey } from '@/ui/drafts';
import { responseOutcome, unsentVisible } from '@/ui/realtime/send-queue';
import { useTypedBeforeHydration } from '@/ui/typed-early';

// Первое сообщение в чат из портала (веха C3): создаёт обращение в режиме живого диалога и открывает его страницу.
// Сбой связи или портала (веха C7, поток Д): текст остаётся в поле с пометкой "не отправлено", лежит на устройстве
// и уходит сам с тем же ключом клиента; сервер повтор узнаёт и второго обращения не создаёт.

export type ChatStartLabels = { example: string; placeholder: string; send: string; sending: string; errorSend: string; errorRate: string; unsent: UnsentLabels & { newRequest: string } };

/** initialBody: текст с главной кабинета (HDT2, И20); клиент проверяет его и отправляет сам. */
export function ChatStart({ locale, userId, labels, initialBody = '' }: { locale: string; userId: string; labels: ChatStartLabels; initialBody?: string }) {
  const router = useRouter();
  const [body, setBody] = useState(initialBody);
  // Первое сообщение может появиться в поле до подключения onChange на медленном телефоне.
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  useTypedBeforeHydration(fieldRef, true, setBody);
  const [error, setError] = useState<string | null>(null);
  const created = useRef<number | null>(null);
  const queue = useUnsent({
    scope: `${userId}:chat-new`,
    send: async ({ key, body: text }) => {
      const response = await fetch('/api/chat/messages', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ body: text, locale, clientKey: key }),
      }).catch(() => null);
      const outcome = await responseOutcome(response);
      if (outcome.kind === 'sent' && response) created.current = ((await response.json()) as { number: number }).number;
      return outcome;
    },
    onSent: () => {
      if (created.current !== null) router.push(`/${locale}/tickets/SUP-${created.current}`);
    },
    onRestore: (text) => setBody((current) => (current.trim() === '' ? text : current)),
  });
  const busy = queue.state.phase === 'sending';
  const refused = queue.state.refused;
  const shownError = error ?? (refused ? (refused.status === 429 ? labels.errorRate : labels.errorSend) : null);

  const send = (event: React.FormEvent) => {
    event.preventDefault();
    if (!body.trim() || busy) return;
    setError(null);
    queue.submit(body);
  };
  return (
    <form onSubmit={send} className="flex flex-col gap-3">
      {shownError && <Alert tone="danger">{shownError}</Alert>}
      {/* Подпись видна (HDT2, И23): подсказка в поле пропадает при вводе. */}
      <Label htmlFor="chat-first">{labels.placeholder}</Label>
      <Textarea
        ref={fieldRef}
        id="chat-first"
        value={body}
        onChange={(e) => {
          setBody(e.target.value);
          // Текст изменён после сбоя: это уже другое сообщение, само оно не уйдёт (решение 0277).
          if (queue.state.unsent && e.target.value !== queue.state.unsent.body) queue.drop();
        }}
        placeholder={labels.example}
        className="min-h-24 max-h-56"
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }
        }}
        rows={4}
        maxLength={20000}
        aria-describedby={unsentVisible(queue.state) ? 'chat-first-unsent' : undefined}
      />
      <UnsentNotice
        id="chat-first-unsent"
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
      {/* Отправка объявляется программе экранного доступа (HDT2, И23). */}
      <p role="status" className="sr-only">
        {busy ? labels.sending : ''}
      </p>
      <Button type="submit" disabled={busy || !body.trim()} className="tablet:self-end">
        {busy ? labels.sending : labels.send}
        <SendHorizontal aria-hidden className="size-4" />
      </Button>
    </form>
  );
}
