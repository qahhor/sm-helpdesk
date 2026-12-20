'use client';

import { ChevronDown } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { Button } from '@/ui/components/button';

// На телефоне длинное предложение Теза не должно вытеснять поле ответа за край экрана.
export function TriageDisclosure({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <div data-testid="triage-strip">
      <Button
        variant="secondary"
        className="min-h-11 w-full justify-between tablet:hidden"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        {label}
        <ChevronDown aria-hidden className={open ? 'size-4 rotate-180' : 'size-4'} />
      </Button>
      <div id={id} className={open ? 'max-tablet:mt-2' : 'max-tablet:hidden'}>
        {children}
      </div>
    </div>
  );
}
