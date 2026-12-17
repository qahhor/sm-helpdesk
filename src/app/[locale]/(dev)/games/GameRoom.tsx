'use client';

import dynamic from 'next/dynamic';
import { useState } from 'react';
import type { WaitGameLabels } from '@/ui/chat/wait-game/labels';
import { Button } from '@/ui/components/button';

// Выбранная игра и витрина магазина читаются из хранилища браузера.
const Arcade = dynamic(() => import('@/ui/chat/wait-game/Arcade'), { ssr: false });

export function GameRoom({ labels }: { labels: WaitGameLabels }) {
  const [open, setOpen] = useState(true);
  if (!open) return <Button onClick={() => setOpen(true)}>{labels.play}</Button>;
  return (
    <section aria-label={labels.title} className="overflow-hidden rounded-card border border-border bg-card shadow-card">
      <Arcade labels={labels} paused={false} close={() => setOpen(false)} />
    </section>
  );
}
