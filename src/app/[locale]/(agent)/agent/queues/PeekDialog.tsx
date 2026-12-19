'use client';

import type { ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Dialog, DialogContent, DialogTitle } from '@/ui/components/dialog';

export function PeekDialog({ number, title, close, href, children }: {
  number: number; title: string; close: string; href: string; children: ReactNode;
}) {
  const router = useRouter();
  return (
    <Dialog open onOpenChange={(open) => {
      if (!open) router.replace(href, { scroll: false });
    }}>
      <DialogContent closeLabel={close} aria-describedby={undefined} className="gap-1 overflow-hidden p-0"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const links = document.querySelectorAll<HTMLElement>('[data-peek="' + number + '"]');
          Array.from(links).find((node) => node.getClientRects().length)?.focus({ preventScroll: true });
        }}
        onKeyDown={(event) => event.stopPropagation()}>
        <DialogTitle className="px-4 pt-4 pe-16">{title}</DialogTitle>
        {children}
      </DialogContent>
    </Dialog>
  );
}
