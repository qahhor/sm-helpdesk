'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Label } from '@/ui/components/label';
import { Textarea } from '@/ui/components/textarea';

// Первое сообщение в чат из портала (веха C3): создаёт обращение в режиме живого диалога и открывает его страницу.

export type ChatStartLabels = { intro: string; placeholder: string; send: string; sending: string; errorSend: string; errorRate: string };

export function ChatStart({ locale, labels }: { locale: string; labels: ChatStartLabels }) {
  const router = useRouter();
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!body.trim() || busy) return;
    setBusy(true);
    setError(null);
    const response = await fetch('/api/chat/messages', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ body, locale }),
    }).catch(() => null);
    if (response?.ok) {
      const { number } = (await response.json()) as { number: number };
      router.push(`/${locale}/tickets/SUP-${number}`);
      return;
    }
    setBusy(false);
    setError(response?.status === 429 ? labels.errorRate : labels.errorSend);
  };
  return (
    <form onSubmit={send} className="flex flex-col gap-3">
      <p className="text-secondary-foreground">{labels.intro}</p>
      {error && <Alert tone="danger">{error}</Alert>}
      <Label htmlFor="chat-first" className="sr-only">
        {labels.placeholder}
      </Label>
      <Textarea id="chat-first" value={body} onChange={(e) => setBody(e.target.value)} placeholder={labels.placeholder} rows={4} maxLength={20000} />
      <Button type="submit" disabled={busy || !body.trim()} className="self-end">
        {busy ? labels.sending : labels.send}
      </Button>
    </form>
  );
}
