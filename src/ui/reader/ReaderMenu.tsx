'use client';

import { type ReactNode, useRef } from 'react';
import { useDetailsClose } from '@/ui/components/DisclosureMenu';

// Меню шапки справки на details (меню языка на телефоне): раскрывается без скриптов, со скриптами закрывается по Esc и
// по нажатию вне, как DisclosureMenu (HDK1 Д8, WCAG 2.1.2).
export function ReaderMenu({ className, testId, children }: { className?: string; testId: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useDetailsClose(ref);
  return (
    <details ref={ref} className={className} data-testid={testId}>
      {children}
    </details>
  );
}
