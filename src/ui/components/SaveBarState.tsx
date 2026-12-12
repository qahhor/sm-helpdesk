'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useHotkey } from '@/ui/hotkeys/bus';
import { Button } from './button';

export type SaveBarLabels = { unsaved: string; undo: string; key: string };

/**
 * Состояние формы полосы сохранения (план U2, шаг U2-4а; решение 0354): после первой правки "Есть несохранённые
 * изменения" и "Отменить", которое возвращает поля к сохранённым значениям. Alt+S сохраняет форму (UX-S-14).
 */
export function SaveBarState({ labels }: { labels: SaveBarLabels }) {
  const root = useRef<HTMLParagraphElement>(null);
  const [dirty, setDirty] = useState(false);
  const form = () => root.current?.closest('form') ?? null;

  useEffect(() => {
    const node = root.current?.closest('form');
    if (!node) return;
    const changed = () => setDirty(true);
    const clean = () => setDirty(false);
    node.addEventListener('input', changed);
    node.addEventListener('change', changed);
    node.addEventListener('reset', clean);
    node.addEventListener('submit', clean);
    return () => {
      node.removeEventListener('input', changed);
      node.removeEventListener('change', changed);
      node.removeEventListener('reset', clean);
      node.removeEventListener('submit', clean);
    };
  }, []);

  useHotkey(
    'form.save',
    useCallback(() => {
      const node = root.current?.closest('form');
      if (!node) return false;
      node.requestSubmit();
      return true;
    }, []),
  );

  return (
    <>
      <p ref={root} role="status" className="me-auto text-sm text-secondary-foreground">
        {dirty ? labels.unsaved : ''}
      </p>
      {dirty && (
        <Button type="button" variant="secondary" onClick={() => form()?.reset()}>
          {labels.undo}
        </Button>
      )}
    </>
  );
}
