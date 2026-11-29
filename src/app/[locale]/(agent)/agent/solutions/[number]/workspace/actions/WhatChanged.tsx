'use client';

import { useState } from 'react';
import type { VersionComparison } from '@/modules/hdk/api/versions';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Dialog, DialogContent, DialogTitle } from '@/ui/components/dialog';
import { versionDiffAction } from '../../actions/versions';
import { ComparisonView } from '../panels/ComparisonView';
import type { VersionLabels } from '../version-labels';

// "Что изменилось" у черновика поверх опубликованной (веха K1, задача 2; UX-W-17): разница сохранённого черновика с
// опубликованной версией того же языка. Строит сервер при каждом открытии.

export function WhatChanged({ number, locale, labels, imageSrc }: { number: number; locale: string; labels: VersionLabels; imageSrc: (fileId: string) => string }) {
  const [open, setOpen] = useState(false);
  const [comparison, setComparison] = useState<VersionComparison | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'failed' | 'none'>('idle');
  const show = async () => {
    setOpen(true);
    setState('loading');
    const response = await versionDiffAction({ number, locale }).catch(() => null);
    if (!response?.ok) return setState('failed');
    setComparison(response.result);
    setState(response.result ? 'idle' : 'none');
  };
  return (
    <>
      <Button variant="secondary" size="small" className="self-start" data-testid="what-changed" onClick={() => void show()}>
        {labels.whatChanged.button}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent closeLabel={labels.whatChanged.close} aria-describedby={undefined}>
          <DialogTitle>{labels.whatChanged.title}</DialogTitle>
          {state === 'loading' && <p className="text-sm text-secondary-foreground">{labels.whatChanged.loading}</p>}
          {state === 'failed' && <Alert tone="danger">{labels.whatChanged.failed}</Alert>}
          {state === 'none' && <p className="text-sm text-secondary-foreground">{labels.whatChanged.none}</p>}
          {state === 'idle' && comparison && <ComparisonView comparison={comparison} labels={labels} imageSrc={imageSrc} />}
        </DialogContent>
      </Dialog>
    </>
  );
}
