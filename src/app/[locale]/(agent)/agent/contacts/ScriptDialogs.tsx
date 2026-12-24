'use client';

import type { ReactNode } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '@/ui/components/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/ui/components/dialog';

export function NewScript({ title, hint, choose, close, children }: {
  title:string; hint:string; choose:string; close:string; children:ReactNode;
}) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button aria-label={title}><Plus aria-hidden className="size-4" /><span className="max-tablet:sr-only">{title}</span></Button>
      </DialogTrigger>
      <DialogContent closeLabel={close}>
        <DialogTitle className="pe-9">{choose}</DialogTitle>
        <DialogDescription>{hint}</DialogDescription>
        <div className="grid min-w-0 gap-2 tablet:grid-cols-2">{children}</div>
      </DialogContent>
    </Dialog>
  );
}

export function ConfirmScript({ title, hint, cancel, close, onConfirm }: {
  title:string; hint:string; cancel:string; close:string; onConfirm:()=>void;
}) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button size="small" variant="ghost" className="text-destructive-on-bg">{title}</Button>
      </DialogTrigger>
      <DialogContent className="max-w-md" closeLabel={close}>
        <DialogTitle className="pe-8">{title}</DialogTitle>
        <DialogDescription>{hint}</DialogDescription>
        <div className="flex flex-wrap justify-end gap-2">
          <DialogClose asChild><Button variant="secondary">{cancel}</Button></DialogClose>
          <DialogClose asChild><Button variant="danger" onClick={onConfirm}>{title}</Button></DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
