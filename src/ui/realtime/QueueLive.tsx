'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { QUEUE_STREAM_URL, useLive } from './live';

// Плашка очереди (веха C0; решение 0261, ответ 2): новое обращение не сдвигает строки открытой страницы, сотрудник
// обновляет список кнопкой, когда готов.

export function QueueLive({ labels }: { labels: { fresh: string; refresh: string } }) {
  const router = useRouter();
  const [fresh, setFresh] = useState(false);
  useLive(QUEUE_STREAM_URL, (signal) => {
    if (signal === 'created') setFresh(true);
  });
  if (!fresh) return null;
  return (
    <div data-queue-fresh="">
      <Alert tone="info">
        <span className="flex flex-wrap items-center gap-3">
          {labels.fresh}
          <Button
            type="button"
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
      </Alert>
    </div>
  );
}
