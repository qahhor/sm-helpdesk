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
          <p role="status" aria-live="polite" className="text-sm text-secondary-foreground" data-testid="save-status">
            {statusText}
          </p>
        )
      )}
      {children}
    </>
  );
}
