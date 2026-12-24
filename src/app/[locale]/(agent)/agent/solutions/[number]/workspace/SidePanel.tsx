'use client';

import type { ComponentProps, ReactNode } from 'react';
import { ReviewPanel } from '../ReviewPanel';

// Боковая панель рабочей области решения (веха K1, задача 0): панель готовности и находки проверки. Панели вех K1 и
// K2 (папка panels/) передаются в children и встают после панели готовности.

export type SidePanelProps = { review: ComponentProps<typeof ReviewPanel>; children?: ReactNode };

export function SidePanel({ review, children }: SidePanelProps) {
  return (
    <>
      <div id="kb-readiness" tabIndex={-1} className="min-w-0 scroll-mt-header">
        <ReviewPanel {...review} />
      </div>
      {children}
    </>
  );
}
