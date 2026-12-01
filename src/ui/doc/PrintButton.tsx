'use client';

import { Printer } from 'lucide-react';
import { Button } from '@/ui/components/button';

/** Кнопка "Печать" страницы печати статьи (веха K3, задача Г3): открывает окно печати браузера. На бумагу не попадает. */
export function PrintButton({ label }: { label: string }) {
  return (
    <Button type="button" variant="secondary" data-testid="print-button" onClick={() => window.print()}>
      <Printer aria-hidden="true" />
      {label}
    </Button>
  );
}
