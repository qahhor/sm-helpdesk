'use client';

import { useEffect, useRef, useState } from 'react';
import { Link } from '@/i18n/navigation';
import { useRouter } from 'next/navigation';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Label } from '@/ui/components/label';
import { Textarea } from '@/ui/components/textarea';
import { handOverUnsent, UnsentNotice, type UnsentLabels, useUnsent } from '@/ui/chat/unsent';
import { browserDrafts, clearDraft, draftKey, saveDraft, useDraft } from '@/ui/drafts';
import { responseOutcome, unsentVisible } from '@/ui/realtime/send-queue';
import { useTypedBeforeHydration } from '@/ui/typed-early';
import { ChatTools, type ChatToolsLabels } from './ChatTools';

export type ChatStartLabels = ChatToolsLabels & {
  example: string;
  placeholder: string;
  restored: string;
  addQuestion: string;
  errorSend: string;
  errorRate: string;
  fileUnavailable: string;
  unsent: UnsentLabels & { newRequest: string };
};

/** Первое сообщение создаёт личное обращение. На устройство пишем только текст, файлы живут до ухода со страницы. */
export function ChatStart({ locale, userId, orgId, labels, initialBody, accept, maxFiles }: {
  locale: string;
  userId: string;
  orgId: string;
  labels: ChatStartLabels;
  initialBody: string;
  accept: string;
  maxFiles: number;
}) {
  const router = useRouter();
  const key = draftKey(userId, `chat-first-${orgId}`);
  const { hydrated, draft } = useDraft(key);
  const [typed, setBody] = useState<string | null>(null);
  const body = typed ?? draft?.body ?? initialBody;
  const [added, setAdded] = useState(false);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  useTypedBeforeHydration(fieldRef, true, setBody);
  const [uploading, setUploading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [opening, setOpening] = useState(false);
  const files = useRef<string[]>([]);
  const created = useRef<number | null>(null);
  const queue = useUnsent({
    scope: `${userId}:chat-new`,
    send: async ({ key: clientKey, body: text }) => {
      const response = await fetch('/api/chat/messages', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ body: text, locale, attachmentIds: files.current, clientKey }),
      }).catch(() => null);
      const outcome = await responseOutcome(response);
      if (outcome.kind === 'sent' && response) created.current = ((await response.json()) as { number: number }).number;
      return outcome;
    },
    onSent: () => {
      if (created.current === null) return;
      clearDraft(browserDrafts(), key);
      setOpening(true);
      router.push(`/${locale}/tickets/SUP-${created.current}`);
    },
    onRestore: (text) => setBody((current) => current ?? text),
  });
  useEffect(() => {
    if (hydrated && typed !== null && !opening) saveDraft(browserDrafts(), key, { body: typed });
  }, [key, typed, hydrated, opening]);

  const busy = opening || queue.state.phase === 'sending';
  const queued = unsentVisible(queue.state);
  const refused = queue.state.refused;
  const error = refused?.code === 'file_unavailable' ? labels.fileUnavailable : refused?.status === 429 ? labels.errorRate : labels.errorSend;
  const change = (value: string) => {
    setBody(value);
    if (queue.state.unsent || refused) queue.drop();
  };
  return (
    <form
      data-testid="chat-compose"
      onSubmit={(event) => {
        event.preventDefault();
        if (!hydrated || !body.trim() || busy || uploading || failed || queued) return;
        files.current = new FormData(event.currentTarget).getAll('attachmentIds').map(String);
        queue.submit(body);
      }}
      className="flex min-w-0 flex-col gap-2 border-t border-border p-4 tablet:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-1">
        <Label htmlFor="chat-first" className="font-semibold" data-required="">{labels.placeholder}</Label>
        {draft?.body && typed === null && <span role="status" className="text-caption text-link">{labels.restored}</span>}
      </div>
      <Textarea
        ref={fieldRef}
        id="chat-first"
        required
        readOnly={busy}
        value={body}
        onChange={(event) => change(event.target.value)}
        placeholder={labels.example}
        className="min-h-28 max-h-56"
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
            event.preventDefault();
            if (!event.repeat && body.trim() && !busy && !queued && !uploading && !failed) event.currentTarget.form?.requestSubmit();
          }
        }}
        rows={4}
        maxLength={20000}
        aria-keyshortcuts="Control+Enter Meta+Enter"
        aria-describedby={queued ? 'chat-first-unsent' : undefined}
      />
      {!added && initialBody && draft?.body && draft.body !== initialBody && (
        <Button type="button" variant="secondary" className="h-auto min-h-control self-start whitespace-normal py-2"
          disabled={busy || body.length + initialBody.length + 1 > 20000}
          onClick={() => {
            change(body.trim() ? `${body}\n${initialBody}` : initialBody);
            setAdded(true);
            fieldRef.current?.focus();
          }}>
          {labels.addQuestion}
        </Button>
      )}
      {refused && <Alert tone="danger">{error}</Alert>}
      <UnsentNotice
        id="chat-first-unsent"
        state={queue.state}
        labels={labels.unsent}
        onRetry={queue.retry}
        onResume={queue.resume}
        fallback={
          <Link href="/tickets/new" className="text-link underline underline-offset-2" onClick={() => {
            handOverUnsent(queue, draftKey(userId, 'new-ticket'));
            clearDraft(browserDrafts(), key);
          }}>
            {labels.unsent.newRequest}
          </Link>
        }
      />
      <ChatTools labels={labels} accept={accept} maxFiles={maxFiles} busy={busy} empty={!hydrated || !body.trim()}
        queued={queued} uploading={uploading} failed={failed} onUploading={setUploading} onFailed={setFailed} onFilesEdited={refused ? queue.drop : undefined} />
    </form>
  );
}
