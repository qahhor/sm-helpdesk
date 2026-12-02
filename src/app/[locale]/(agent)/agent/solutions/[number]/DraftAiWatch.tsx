'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Alert } from '@/ui/components/alert';
import { draftAiStatusAction } from './actions/draft-ai';

// "Claude готовит черновик" (веха K5, задача 11; решение 0244, U-M13). Писать можно сразу, поэтому страница не
// обновляется раз в 3 секунды: обновление пересоздавало редактор под курсором автора. Панель опрашивает состояние задачи
// раз в 3 секунды, не дольше 3 минут, и обновляет страницу один раз, когда модель записала текст в черновик. Задача
// кончилась иначе (автор уже пишет, предел, сбой): фраза ожидания уходит, итог покажет следующее открытие страницы.

const EVERY_MS = 3000;
const LIMIT_MS = 180_000;

type Status = Parameters<typeof afterDraftStatus>[0];

/** Что делать по состоянию задачи: ждать, обновить страницу (текст модели в черновике) или убрать фразу ожидания. */
export function afterDraftStatus(status: 'pending' | 'ready' | 'not_confident' | 'failed' | 'limited' | 'unavailable' | 'disabled' | 'skipped' | null): 'wait' | 'refresh' | 'hide' {
  if (status === null || status === 'pending') return 'wait';
  return status === 'ready' || status === 'not_confident' ? 'refresh' : 'hide';
}

export function DraftAiWatch({ number, locale, text }: { number: number; locale: string; text: string }) {
  const router = useRouter();
  const [shown, setShown] = useState(true);
  useEffect(() => {
    const started = Date.now();
    const timer = window.setInterval(async () => {
      if (Date.now() - started > LIMIT_MS) return window.clearInterval(timer);
      const response = await draftAiStatusAction({ number, locale }).catch(() => null);
      const next = response?.ok ? afterDraftStatus(response.status as Status) : 'wait';
      if (next === 'wait') return;
      window.clearInterval(timer);
      if (next === 'refresh') router.refresh();
      else setShown(false);
    }, EVERY_MS);
    return () => window.clearInterval(timer);
  }, [number, locale, router]);
  return shown ? <Alert tone="info">{text}</Alert> : null;
}
