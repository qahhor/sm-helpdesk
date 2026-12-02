'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import { Button } from '@/ui/components/button';
import { requestLinkCheckAction } from './actions/links';

// Кнопка "Проверить ссылки" (веха K5, задача 12): ставит задачу kb.links и полминуты обновляет страницу раз в 3 секунды,
// пока фоновый процесс проверяет ссылки. Итог одной фразой в живой области.

const EVERY_MS = 3000;
const LIMIT_MS = 30_000;

export function LinkCheckButton({ number, locale, versionId, labels }: { number: number; locale: string; versionId: string; labels: { check: string; requested: string; failed: string } }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [status, setStatus] = useState<'requested' | 'failed' | null>(null);
  useEffect(() => {
    if (status !== 'requested') return;
    const started = Date.now();
    const timer = window.setInterval(() => {
      if (Date.now() - started > LIMIT_MS) window.clearInterval(timer);
      else router.refresh();
    }, EVERY_MS);
    return () => window.clearInterval(timer);
  }, [status, router]);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        type="button"
        variant="secondary"
        size="small"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const result = await requestLinkCheckAction({ number, locale, versionId }).catch(() => ({ ok: false }));
            setStatus(result.ok ? 'requested' : 'failed');
          })
        }
      >
        {labels.check}
      </Button>
      <p role="status" className="text-sm text-secondary-foreground">
        {status === 'requested' ? labels.requested : status === 'failed' ? labels.failed : ''}
      </p>
    </div>
  );
}
