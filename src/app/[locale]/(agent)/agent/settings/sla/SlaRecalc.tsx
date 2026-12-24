'use client';

import { CalendarSync } from 'lucide-react';
import { useState, useTransition } from 'react';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { previewRecalcAction, type RecalcView, startRecalcAction } from './actions';

type Labels = Record<'text' | 'check' | 'checking' | 'run' | 'reauth', string>;

// Пересчёт сроков открытых обращений после правки графика и праздников (план HDR2, 0.3): сначала число затронутых,
// затем запуск. Сам пересчёт идёт фоном, повторная проверка показывает, остались ли прежние сроки.
export function SlaRecalc({ labels, reauthHref }: { labels: Labels; reauthHref: string }) {
  const [view, setView] = useState<RecalcView | null>(null);
  const [pending, start] = useTransition();
  const run = (action: () => Promise<RecalcView>) => start(async () => setView(await action()));
  return (
    <Card data-sla-recalc="" className="flex min-w-0 flex-col gap-3 p-3 tablet:p-4">
      <p className="max-w-prose text-sm text-secondary-foreground">{labels.text}</p>
      {view && (
        <FocusNotice trigger={view}>
          <Alert tone={view.tone}>
            {view.lines.map((line) => <p key={line}>{line}</p>)}
            {view.reauth && <a href={reauthHref} className="font-semibold underline">{labels.reauth}</a>}
          </Alert>
        </FocusNotice>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {view?.canRun && <Button disabled={pending} onClick={() => run(startRecalcAction)}>{labels.run}</Button>}
        <Button variant="secondary" disabled={pending} onClick={() => run(previewRecalcAction)}>
          <CalendarSync aria-hidden className="size-4" />{pending ? labels.checking : labels.check}
        </Button>
      </div>
    </Card>
  );
}
