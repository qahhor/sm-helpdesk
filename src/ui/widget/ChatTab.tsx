'use client';

import { useEffect, useState } from 'react';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Label } from '@/ui/components/label';
import { Textarea } from '@/ui/components/textarea';
import { useWidget } from './session';
import { TicketView } from './TicketView';

// Вкладка "Чат" в виджете Smartup (веха C3, ТЗ 19.9, 19.14, CH-04, CH-37; план C3, решения 2 и 3). Есть открытое
// обращение из чата: его переписка с обновлением по потоку и полосой чата. Нет: поле первого сообщения. Контекст
// экрана Smartup сервер берёт из токена виджета, клиент его не задаёт.

export function ChatTab({ accept, maxFiles }: { accept: string; maxFiles: number }) {
  const w = useWidget();
  const l = w.labels;
  const [number, setNumber] = useState<number | null | undefined>(undefined);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void w
      .request('/api/chat/messages')
      .then(async (response) => (response.ok ? ((await response.json()) as { ticket: { number: number } | null }) : null))
      .then((view) => live && setNumber(view?.ticket?.number ?? null))
      .catch(() => live && setNumber(null));
    return () => {
      live = false;
    };
    // Чат ищется при открытии вкладки.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (number === undefined) return <p className="text-secondary-foreground" role="status">{l['panel.waiting']}</p>;
  if (number !== null) return <TicketView key={number} number={number} accept={accept} maxFiles={maxFiles} chat />;

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!body.trim() || busy) return;
    setBusy(true);
    setError(null);
    const h = w.hints;
    const context = { moduleCode: h.module, screen: h.form, version: h.appVersion, errorCode: h.errorCode, errorText: h.errorText };
    const response = await w.request('/api/chat/messages', { method: 'POST', body: { body, locale: w.locale, context } }).catch(() => null);
    setBusy(false);
    if (response?.ok) {
      const created = (await response.json()) as { number: number };
      setBody('');
      setNumber(created.number);
      return;
    }
    setError(response?.status === 429 ? (l['chat.errors.rateLimited'] ?? '') : (l['chat.errors.send'] ?? ''));
  };

  return (
    <form onSubmit={send} className="flex flex-col gap-3" data-testid="widget-chat-start">
      <h1 className="text-xl font-bold">{l['chat.title']}</h1>
      <p className="text-secondary-foreground">{l['chat.intro']}</p>
      {error && <Alert tone="danger">{error}</Alert>}
      <Label htmlFor="widget-chat-first" className="sr-only">
        {l['chat.placeholder']}
      </Label>
      <Textarea id="widget-chat-first" value={body} maxLength={20000} rows={4} placeholder={l['chat.placeholder']} onChange={(e) => setBody(e.target.value)} />
      <Button type="submit" disabled={busy || !body.trim()} className="self-end">
        {busy ? l['chat.sending'] : l['chat.send']}
      </Button>
    </form>
  );
}
