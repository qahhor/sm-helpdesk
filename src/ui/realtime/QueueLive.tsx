'use client';

import { X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { QUEUE_STREAM_URL, useLive } from './live';

// Плашка очереди (веха C0; решение 0261, ответ 2): новое обращение не сдвигает строки открытой страницы, сотрудник
// обновляет список кнопкой, когда готов.

export function QueueLive({ labels }: { labels: { fresh: string; refresh: string; close: string } }) {
  const router = useRouter();
  const [fresh, setFresh] = useState(false);
  useLive(QUEUE_STREAM_URL, (signal) => {
    if (signal === 'created') setFresh(true);
  });
  if (!fresh) return null;
  return (
    <div data-queue-fresh="" className="fixed inset-x-0 bottom-3 z-notice mx-auto mb-[env(safe-area-inset-bottom)] w-fit max-w-full px-3">
      <Alert tone="info" className="items-center shadow-card">
        <span className="flex items-center gap-2">
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {labels.fresh}
            <Button
              variant="secondary"
              size="small"
              onClick={() => {
                setFresh(false);
                router.refresh();
              }}
            >
              {labels.refresh}
            </Button>
          </span>
          <Button variant="ghost" size="icon" aria-label={labels.close} title={labels.close} onClick={() => setFresh(false)}>
            <X className="size-4" aria-hidden />
          </Button>
        </span>
      </Alert>
    </div>
  );
}
