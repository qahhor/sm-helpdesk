'use client';

import { useState, useTransition } from 'react';
import { Alert } from '@/ui/components/alert';
import { Button } from '@/ui/components/button';
import { exportReport } from './actions';

export function ExportReport({
  filters,
  label,
  error,
}: {
  filters: { from: string; to: string; orgId?: string; ownerId?: string };
  label: string;
  error: string;
}) {
  const [pending, start] = useTransition();
  const [failed, setFailed] = useState(false);
  return (
    <>
      <Button
        variant="secondary"
        type="button"
        disabled={pending}
        onClick={() =>
          start(async () => {
            setFailed(false);
            try {
              const csv = await exportReport(filters);
              const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
              const link = document.createElement('a');
              link.href = url;
              link.download = 'cc1-' + filters.from + '-' + filters.to + '.csv';
              link.click();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
            } catch {
              setFailed(true);
            }
          })
        }
      >
        {label}
      </Button>
      {failed && <Alert tone="danger">{error}</Alert>}
    </>
  );
}
