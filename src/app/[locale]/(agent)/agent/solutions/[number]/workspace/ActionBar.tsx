'use client';

import type { ReactNode } from 'react';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import type { WorkspaceLabels } from '../SolutionWorkspace';

// Строка действий рабочей области решения (веха K1, задача 0): состояние сохранения или конфликт с кнопкой
// перезагрузки. Действия вех K1 и K2 (папка actions/) передаются в children и встают после строки состояния.

export type ActionBarProps = {
  labels: WorkspaceLabels;
  canWrite: boolean;
  /** Черновик изменили в другой вкладке: сохранение остановлено до перезагрузки. */
  conflict: boolean;
  statusText: string;
  children?: ReactNode;
};

export function ActionBar({ labels, canWrite, conflict, statusText, children }: ActionBarProps) {
  return (
    <>
      {conflict ? (
        <Alert tone="danger">
          {labels.status.conflict}{' '}
          <Button variant="secondary" size="small" onClick={() => window.location.reload()}>
            {labels.reload}
          </Button>
        </Alert>
      ) : (
        canWrite && (
          <p role="status" aria-live="polite" className="flex min-h-control items-center gap-2 rounded-control bg-card px-3 py-2 text-sm font-medium text-secondary-foreground shadow-hairline group-data-[save-status=saved]:text-label-green-fg group-data-[save-status=error]:text-destructive-on-bg group-data-[save-status=offline]:text-label-orange-fg" data-testid="save-status">
            <span aria-hidden className="size-2 shrink-0 rounded-chip bg-current" />{statusText}
          </p>
        )
      )}
      {children}
    </>
  );
}
