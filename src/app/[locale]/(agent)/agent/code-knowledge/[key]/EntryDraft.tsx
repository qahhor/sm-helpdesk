'use client';

import { createContext, type ReactNode, useContext, useRef, useState } from 'react';
import { SubmitButton } from '@/ui/components/SubmitButton';

// Несохранённая правка записи каталога (HDA2, У9; решение 0568). Пока в форме "Править" есть изменения, "Утвердить"
// не отправляется: утвердилась бы сохранённая версия, а правка пропала бы при переходе. Вместо этого рядом с кнопкой
// подсказка сначала сохранить правку, ввод остаётся в полях. Без скриптов кнопка отправляет форму как раньше.

type Draft = { dirty: boolean; setDirty: (dirty: boolean) => void };

const DraftContext = createContext<Draft>({ dirty: false, setDirty: () => {} });

export function EntryDraftProvider({ children }: { children: ReactNode }) {
  const [dirty, setDirty] = useState(false);
  return <DraftContext value={{ dirty, setDirty }}>{children}</DraftContext>;
}

export const useEntryDraft = (): Draft => useContext(DraftContext);

export function ApproveEntryForm({ action, label, hint, children }: { action: (form: FormData) => Promise<void>; label: string; hint: string; children: ReactNode }) {
  const { dirty } = useEntryDraft();
  const [blocked, setBlocked] = useState(false);
  const hintRef = useRef<HTMLParagraphElement>(null);
  return (
    <form
      action={action}
      onSubmit={(event) => {
        if (!dirty) return;
        event.preventDefault();
        setBlocked(true);
        hintRef.current?.focus();
      }}
      className="flex flex-col gap-2"
    >
      {children}
      <SubmitButton className="self-start">{label}</SubmitButton>
      <p ref={hintRef} tabIndex={-1} role="status" className="text-sm text-secondary-foreground outline-none" data-testid="code-entry-approve-hint">
        {blocked && dirty ? hint : ''}
      </p>
    </form>
  );
}
