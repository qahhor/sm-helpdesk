'use client';

import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { QUEUE_STREAM_URL, useLive } from '@/ui/realtime/live';
import { SETTLE_MS, WORKSPACE_API, workspaceGet } from '@/ui/agent/workspace-requests';
import type { CallCardView } from './actions';
import type { CallCardLabels } from './CallCard';

// Подписка работает сразу. Форму и действия загружаем, только когда у сотрудника есть звонок.
const CardBody = lazy(() => import('./CallCard'));

export function CallCard({ labels }: { labels: CallCardLabels }) {
  const [card, setCard] = useState<CallCardView | null>(null);
  // Обычный запрос, а не действие сервера: чтение карточки не стоит в очереди действий сотрудника (план IMP2, решение 3).
  const load = useCallback(() => {
    workspaceGet<CallCardView | null>(WORKSPACE_API.callCard).then(setCard, () => undefined);
  }, []);
  // Первое чтение после паузы открытия страницы (SETTLE_MS); новый звонок приходит сигналом потока сразу.
  useEffect(() => {
    const timer = window.setTimeout(load, SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [load]);
  useLive(QUEUE_STREAM_URL, (signal) => {
    if (signal === 'call' || signal === 'resync' || signal === 'poll') load();
  });
  // Новый звонок: своя карточка со своим состоянием формы (ошибка прошлого звонка не переносится).
  if (!card) return null;
  return (
    <Suspense fallback={<span role="status" className="sr-only">{labels.region}</span>}>
      <CardBody key={card.callId} card={card} labels={labels} reload={load} />
    </Suspense>
  );
}
