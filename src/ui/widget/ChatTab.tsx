'use client';

import { SendHorizontal } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Label } from '@/ui/components/label';
import { Textarea } from '@/ui/components/textarea';
import { responseOutcome, unsentVisible } from '@/ui/realtime/send-queue';
import { handOverUnsent, UnsentNotice, useUnsent } from '@/ui/chat/unsent';
import { draftKey } from '@/ui/drafts';
import { fill, useWidget } from './session';
import { TicketView } from './TicketView';
import { unsentWidgetLabels } from './unsent-labels';
import { PageTitle } from '@/ui/components/typography';

// Вкладка "Чат" в виджете Smartup (веха C3, ТЗ 19.9, 19.14, CH-04, CH-37; план C3, решения 2 и 3). Есть открытое
// обращение из чата: его переписка с обновлением по потоку и полосой чата. Нет: поле первого сообщения. Контекст
// экрана Smartup сервер берёт из токена виджета, клиент его не задаёт. Сбой связи (веха C7, поток Д): первое
// сообщение остаётся в поле с пометкой "не отправлено" и уходит само с тем же ключом клиента.
// Чат не включён организации (решение 0304): вкладки в рамке нет, а открытый напрямую экран объясняет это и ведёт на
// вкладку "Сообщить"; сервер отклоняет чат и сам (403 chat_disabled).

export function ChatTab({ accept, maxFiles }: { accept: string; maxFiles: number }) {
  const w = useWidget();
  const l = w.labels;
  // undefined: ещё ищется; null: чата нет, поле первого сообщения; 'disabled': чат не включён организации.
  const [number, setNumber] = useState<number | null | undefined | 'disabled'>(w.chatEnabled ? undefined : 'disabled');
  const [body, setBody] = useState('');
  // Срок ответа для строки под приветствием (пункт Crisp CR-1, решение 0389 п.14): только в рабочее время.
  const [replyMinutes, setReplyMinutes] = useState<number | null>(null);
  const created = useRef<number | null>(null);
  const queue = useUnsent({
    // Ключ на устройстве: пользователь и организация из токена виджета; без них только память страницы.
    scope: w.draftScope ? `${w.draftScope}:chat-new` : null,
    send: async ({ key, body: text }) => {
      const h = w.hints;
      const context = { moduleCode: h.module, screen: h.form, version: h.appVersion, errorCode: h.errorCode, errorText: h.errorText };
      const response = await w.request('/api/chat/messages', { method: 'POST', body: { body: text, locale: w.locale, context, clientKey: key } }).catch(() => null);
      const outcome = await responseOutcome(response);
      if (outcome.kind === 'sent' && response) created.current = ((await response.json()) as { number: number }).number;
      return outcome;
    },
    onSent: () => {
      setBody('');
      if (created.current !== null) setNumber(created.current);
    },
    onRestore: (text) => setBody((current) => (current.trim() === '' ? text : current)),
  });

  useEffect(() => {
    let live = true;
    if (!w.chatEnabled) return;
    void w
      .request('/api/chat/messages')
      .then(async (response) => {
        if (response.status === 403) return ((await response.json().catch(() => null)) as { code?: string } | null)?.code === 'chat_disabled' ? ('disabled' as const) : null;
        if (!response.ok) return null;
        const view = (await response.json()) as { ticket: { number: number } | null; replyMinutes?: number | null };
        if (live && typeof view.replyMinutes === 'number') setReplyMinutes(view.replyMinutes);
        return view.ticket?.number ?? null;
      })
      .then((found) => live && setNumber(found))
      .catch(() => live && setNumber(null));
    return () => {
      live = false;
    };
    // Чат ищется при открытии вкладки.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (number === undefined) return <p className="text-secondary-foreground" role="status">{l['panel.waiting']}</p>;
  if (number === 'disabled')
    return (
      <div className="flex flex-col gap-3" data-testid="widget-chat-disabled">
        <PageTitle>{l['chat.title']}</PageTitle>
        <p className="text-secondary-foreground">{l['chat.disabled']}</p>
        <Button type="button" className="self-start" onClick={w.nav.report}>
          {l['chat.disabledAction']}
        </Button>
      </div>
    );
  if (number !== null) return <TicketView key={number} number={number} accept={accept} maxFiles={maxFiles} chat />;

  const busy = queue.state.phase === 'sending';
  const refused = queue.state.refused;
  const error = refused ? (refused.status === 429 ? (l['chat.errors.rateLimited'] ?? '') : (l['chat.errors.send'] ?? '')) : null;
  const send = (event: React.FormEvent) => {
    event.preventDefault();
    if (!body.trim() || busy) return;
    queue.submit(body);
  };

  return (
    <form onSubmit={send} className="flex flex-col gap-3 rounded-card bg-card p-4 shadow-hairline" data-testid="widget-chat-start">
      <PageTitle>{l['chat.title']}</PageTitle>
      <p className="rounded-card rounded-ss-none bg-selected p-3 text-selected-foreground">{l['chat.intro']}</p>
      {replyMinutes !== null && (
        <p className="text-sm font-semibold" data-chat-reply="">
          {fill(l['chat.reply'] ?? '', { minutes: replyMinutes })}
        </p>
      )}
      {error && <Alert tone="danger">{error}</Alert>}
      <Label htmlFor="widget-chat-first" className="sr-only">
        {l['chat.placeholder']}
      </Label>
      <Textarea
        id="widget-chat-first"
        className="min-h-24 max-h-48"
        value={body}
        maxLength={20000}
        rows={4}
        placeholder={l['chat.placeholder']}
        onChange={(e) => {
          setBody(e.target.value);
          if (queue.state.unsent && e.target.value !== queue.state.unsent.body) queue.drop();
        }}
        aria-describedby={unsentVisible(queue.state) ? 'widget-chat-unsent' : undefined}
      />
      <UnsentNotice
        id="widget-chat-unsent"
        state={queue.state}
        labels={unsentWidgetLabels(l)}
        onRetry={queue.retry}
        onResume={queue.resume}
        fallback={
          // Текст уходит в черновик вкладки "Сообщить", очередь снимается (проверка C7, И2).
          <button
            type="button"
            className="text-link underline underline-offset-2"
            onClick={() => {
              handOverUnsent(queue, w.draftScope ? draftKey(w.draftScope, 'widget-report') : null);
              w.nav.report();
            }}
          >
            {l['chat.unsent.newRequest']}
          </button>
        }
      />
      <Button type="submit" disabled={busy || !body.trim()} className="w-full">
        <SendHorizontal aria-hidden className="size-4" />
        {busy ? l['chat.sending'] : l['chat.send']}
      </Button>
    </form>
  );
}
