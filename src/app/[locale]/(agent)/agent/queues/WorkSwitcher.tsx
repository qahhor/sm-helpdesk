'use client';

import { PanelsTopLeft } from 'lucide-react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { Button } from '@/ui/components/button';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/ui/components/dialog';
import { workAction } from './work-actions';

const WorkList = lazy(() => import('./WorkList'));

export type Labels = Record<'title' | 'open' | 'drafts' | 'remove' | 'fresh' | 'draft' | 'empty' | 'more' | 'failed' | 'loading' | 'close', string>;
export type Result = Awaited<ReturnType<typeof workAction>>;

function read(key: string): number[] {
  try {
    const ids: unknown = JSON.parse(sessionStorage.getItem(key) ?? '[]');
    return Array.isArray(ids) ? [...new Set<number>(ids.filter((item) => Number.isSafeInteger(item) && item > 0))].slice(0, 30) : [];
  } catch { return []; }
}
function save(key: string, ids: number[]) {
  try { sessionStorage.setItem(key, JSON.stringify(ids)); } catch { /* Личные черновики доступны и без хранилища. */ }
}

export function WorkSwitcher({ user, current, labels }: { user: string; current?: number; labels: Labels }) {
  const key = 'hub:open:' + user;
  const [initial, setInitial] = useState<Promise<Result | null> | null>(null);
  useEffect(() => {
    if (current) save(key, [current, ...read(key).filter((id) => id !== current)].slice(0, 30));
  }, [key, current]);

  return (
    <Dialog open={!!initial} onOpenChange={(open) => setInitial(open ? workAction(read(key)).catch(() => null) : null)}>
      <DialogTrigger asChild>
        <Button size="small" variant="ghost" title={labels.title} aria-label={labels.title}>
          <PanelsTopLeft className="size-4" aria-hidden />
          <span className="max-wide:sr-only">{labels.open}</span>
        </Button>
      </DialogTrigger>
      <DialogContent closeLabel={labels.close} aria-describedby={undefined} onKeyDown={(event) => event.stopPropagation()}>
        <DialogTitle className="pe-10">{labels.title}</DialogTitle>
        {initial && <Suspense fallback={<p role="status">{labels.loading}</p>}>
          <WorkList initial={initial} labels={labels} current={current} close={() => setInitial(null)}
            remove={(number) => save(key, read(key).filter((n) => n !== number))} />
        </Suspense>}
      </DialogContent>
    </Dialog>
  );
}
