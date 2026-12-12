'use client';

import { useState, useTransition } from 'react';
import { Button } from '@/ui/components/button';
import { replyDraftAction } from './actions';
import { COMPOSER_INSERT } from './Composer';

// "Ответ из решения" (веха CMP1-1, часть А; решение 0350, п. 1): черновик ответа клиенту из опубликованного решения.
// Модель не вызывается: текст собирает сервер из шаблонов на языке обращения и дословных строк решения. Черновик
// попадает в поле ответа тем же событием, что шаблоны и ссылка на решение; отправляет сотрудник сам.
export function ReplyFromSolution({ number, article, label }: { number: number; article: number; label: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const onClick = () =>
    start(async () => {
      const result = await replyDraftAction(number, article);
      if ('error' in result) {
        setError(result.error);
        return;
      }
      setError(null);
      window.dispatchEvent(new CustomEvent(COMPOSER_INSERT, { detail: { text: result.text, fallback: false } }));
    });
  return (
    <div className="flex flex-col items-start gap-1">
      <Button type="button" variant="secondary" size="small" disabled={pending} onClick={onClick} data-reply-from-solution={article}>
        {label}
      </Button>
      {error && (
        <p role="status" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
