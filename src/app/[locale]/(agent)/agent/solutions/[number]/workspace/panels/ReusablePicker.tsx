'use client';

import { startTransition, useEffect, useId, useState } from 'react';
import { Button } from '@/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/ui/components/dialog';
import { EmptyState } from '@/ui/components/EmptyState';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { searchBlocksAction } from '../../../../kb/blocks/actions';

// Выбор повторно используемого блока для вставки в статью (веха K1, задачи 1 и 6; KB-27; решение 0206). Окно открывает
// кнопка панели или команда "/" редактора. Список готовит страница: действующие блоки, видимые сотруднику, с аудиторией
// не уже статьи (база проверит то же при сохранении). Языки с опубликованной версией видны сразу: статья без версии
// блока на своём языке не опубликуется (пункт готовности reusable).

export type ReusableChoice = { blockId: string; name: string; spaceName: string; published: string };

export type ReusablePickerLabels = {
  title: string;
  description: string;
  search: string;
  empty: string;
  emptyHint: string;
  insert: string;
  close: string;
  notPublished: string;
  loading: string;
  retry: string;
};

export function ReusablePicker({
  open,
  number,
  locale,
  blocks,
  labels,
  onDone,
}: {
  open: boolean;
  number: number;
  locale: string;
  blocks: readonly ReusableChoice[];
  labels: ReusablePickerLabels;
  onDone: (choice: ReusableChoice | null) => void;
}) {
  const searchId = useId();
  const [request, setRequest] = useState({ query: '', composing: false });
  const [reply, setReply] = useState<{ request: typeof request; number: number; locale: string; rows?: ReusableChoice[] }>();
  const needle = request.query.trim();
  useEffect(() => {
    if (!open || !needle || request.composing) return;
    let active = true;
    const timer = setTimeout(() => startTransition(async () => {
      try {
        const rows = await searchBlocksAction(number, locale, needle);
        if (active) setReply({ request, number, locale, rows });
      } catch {
        if (active) setReply({ request, number, locale });
      }
    }), 250);
    return () => { active = false; clearTimeout(timer); };
  }, [open, request, number, locale, needle]);
  const current = reply?.request === request && reply.number === number && reply.locale === locale ? reply : undefined;
  const shown = needle ? current?.rows : blocks;
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onDone(null)}>
      <DialogContent closeLabel={labels.close} data-testid="reusable-picker">
        <DialogTitle>{labels.title}</DialogTitle>
        <DialogDescription>{labels.description}</DialogDescription>
        <div className="flex flex-col gap-1">
          <Label htmlFor={searchId}>{labels.search}</Label>
          <Input id={searchId} type="search" value={request.query} maxLength={100} autoComplete="off"
            onCompositionStart={() => setRequest({ ...request, composing: true })}
            onCompositionEnd={event => setRequest({ query: event.currentTarget.value, composing: false })}
            onChange={event => setRequest({ ...request, query: event.target.value })} />
        </div>
        {!shown ? (
          current ? <Button type="button" variant="secondary" onClick={() => setRequest({ ...request })}>{labels.retry}</Button>
            : <p role="status">{labels.loading}</p>
        ) : shown.length === 0 ? (
          <EmptyState title={labels.empty} text={labels.emptyHint} />
        ) : (
          <ul className="flex flex-col gap-2">
            {shown.map((block) => (
              <li key={block.blockId} className="flex flex-wrap items-center justify-between gap-2 rounded-control border border-border p-3">
                <span className="flex min-w-0 flex-col">
                  <span className="font-semibold break-words">{block.name}</span>
                  <span className="text-sm text-secondary-foreground">
                    {block.spaceName} · {block.published || labels.notPublished}
                  </span>
                </span>
                <Button type="button" variant="secondary" onClick={() => onDone(block)} aria-label={`${labels.insert}: ${block.name}`}>
                  {labels.insert}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
