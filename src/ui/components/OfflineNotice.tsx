'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { clsx as cn } from 'clsx';
import { holdSubmitWhileOffline, offlineView, subscribeConnection } from '@/ui/offline';

// Баннер "нет сети" кабинета клиента (ТЗ 8.5; план U1, решение 10; решение 0306). Появляется при потере связи под
// шапкой и не уходит со страницы при прокрутке. Без связи формы не отправляются: текст остаётся в полях, баннер
// говорит, что отправка не прошла; когда связь вернулась, предлагает отправить ещё раз. Область объявляется вежливо и
// стоит в разметке всегда (живая область должна существовать до первого сообщения). Без скриптов баннера нет.

export type OfflineLabels = { offline: string; held: string; back: string };

const BACK_MS = 10_000;
const subscribe = (onChange: () => void) => subscribeConnection(window, onChange);
const readOnline = () => navigator.onLine;
// На сервере и при оживлении страницы связь считается есть: баннер не мигает.
const serverOnline = () => true;

export function OfflineNotice({ labels }: { labels: OfflineLabels }) {
  const online = useSyncExternalStore(subscribe, readOnline, serverOnline);
  const [held, setHeld] = useState(false);
  useEffect(() => holdSubmitWhileOffline(window, readOnline, () => setHeld(true)), []);
  useEffect(() => {
    if (!online || !held) return;
    const id = window.setTimeout(() => setHeld(false), BACK_MS);
    return () => window.clearTimeout(id);
  }, [online, held]);
  const view = offlineView(online, held);
  return (
    // Пустой блок не занимает высоты: отступы только у сообщения.
    <div role="status" className="sticky top-header z-notice mx-auto w-full max-w-client px-4" data-offline={view === 'none' ? undefined : view}>
      {view !== 'none' && (
        <p className={cn('mt-3 rounded-control border px-3 py-2 text-sm shadow-card', view === 'back' ? 'border-success bg-success-bg text-foreground' : 'border-border bg-card font-medium text-foreground')}>
          {labels[view]}
        </p>
      )}
    </div>
  );
}
