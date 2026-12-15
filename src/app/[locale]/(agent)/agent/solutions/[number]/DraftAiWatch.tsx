'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Alert, type AlertTone } from '@/ui/components/alert';
import { draftAiStatusAction } from './actions/draft-ai';

// "Тез готовит черновик" (веха K5, задача 11; решение 0244, U-M13). Писать можно сразу, поэтому страница не
// обновляется раз в 3 секунды: обновление пересоздавало редактор под курсором автора. Панель опрашивает состояние задачи
// раз в 3 секунды, не дольше 3 минут, и обновляет страницу один раз, когда модель записала текст в черновик. Задача
// кончилась иначе (автор уже пишет, предел, сбой): фраза ожидания сменяется итогом. Опрос истёк: фраза "дольше
// обычного" (HDK1 У6, решение 0513).

const EVERY_MS = 3000;
const LIMIT_MS = 180_000;

type Status = Parameters<typeof afterDraftStatus>[0];
type Outcome = 'failed' | 'limited' | 'unavailable' | 'disabled' | 'skipped';
export type DraftAiTexts = { status: Record<Outcome, string>; overdue: string };

/** Что делать по состоянию задачи: ждать, обновить страницу (текст модели в черновике) или показать итог. */
export function afterDraftStatus(status: 'pending' | 'ready' | 'not_confident' | Outcome | null): 'wait' | 'refresh' | 'show' {
  if (status === null || status === 'pending') return 'wait';
  return status === 'ready' || status === 'not_confident' ? 'refresh' : 'show';
}

/** Итог задачи текстом: сбой и предел выделены, остальное справкой. */
export function draftAiNotice(outcome: Outcome | 'overdue', texts: DraftAiTexts): { tone: AlertTone; text: string } {
  if (outcome === 'overdue') return { tone: 'info', text: texts.overdue };
  return { tone: outcome === 'failed' || outcome === 'limited' ? 'danger' : 'info', text: texts.status[outcome] };
}

export function DraftAiWatch({ number, locale, text, texts }: { number: number; locale: string; text: string; texts: DraftAiTexts }) {
  const router = useRouter();
  const [outcome, setOutcome] = useState<Outcome | 'overdue' | null>(null);
  useEffect(() => {
    const started = Date.now();
    const timer = window.setInterval(async () => {
      if (Date.now() - started > LIMIT_MS) {
        window.clearInterval(timer);
        setOutcome('overdue');
        return;
      }
      const response = await draftAiStatusAction({ number, locale }).catch(() => null);
      const status = response?.ok ? (response.status as Status) : null;
      const next = afterDraftStatus(status);
      if (next === 'wait') return;
      window.clearInterval(timer);
      if (next === 'refresh') router.refresh();
      else setOutcome(status as Outcome);
    }, EVERY_MS);
    return () => window.clearInterval(timer);
  }, [number, locale, router]);
  if (outcome === null) return <Alert tone="info">{text}</Alert>;
  const notice = draftAiNotice(outcome, texts);
  return <Alert tone={notice.tone}>{notice.text}</Alert>;
}
