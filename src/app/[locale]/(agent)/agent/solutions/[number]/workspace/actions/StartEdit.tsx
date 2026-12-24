'use client';

import { PencilLine } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { startEditAction } from '../../actions/versions';
import type { VersionLabels } from '../version-labels';

// "Править" у опубликованной статьи (веха K1, задача 2; SK2, шаг 1; KB-19): черновик поверх опубликованной версии,
// затем страница открывается заново уже в правке. Читатели видят прежний текст до публикации черновика.

export function StartEdit({ number, locale, labels }: { number: number; locale: string; labels: VersionLabels['edit'] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const start = async () => {
    setBusy(true);
    setFailed(false);
    const response = await startEditAction({ number, locale }).catch(() => null);
    if (!response?.ok || response.result.status === 'no_published') {
      setBusy(false);
      setFailed(true);
      return;
    }
    router.refresh();
  };
  return (
    <div className="flex flex-col gap-3 rounded-card bg-selected p-3 text-selected-foreground tablet:flex-row tablet:items-center" data-testid="start-edit">
      <p className="min-w-0 flex-1 text-sm">{labels.hint}</p>
      <Button className="shrink-0 self-start tablet:self-center" disabled={busy} onClick={() => void start()}>
        <PencilLine className="size-4" aria-hidden />{labels.button}
      </Button>
      {failed && <Alert tone="danger">{labels.failed}</Alert>}
    </div>
  );
}
