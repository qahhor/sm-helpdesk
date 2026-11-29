'use client';

import { useId, useState } from 'react';
import { Button } from '@/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/ui/components/dialog';
import { EmptyState } from '@/ui/components/EmptyState';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';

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
};

export function ReusablePicker({
  open,
  blocks,
  labels,
  onDone,
}: {
  open: boolean;
  blocks: readonly ReusableChoice[];
  labels: ReusablePickerLabels;
  onDone: (choice: ReusableChoice | null) => void;
}) {
  const searchId = useId();
  const [query, setQuery] = useState('');
  const needle = query.trim().toLocaleLowerCase();
  const shown = needle ? blocks.filter((block) => block.name.toLocaleLowerCase().includes(needle)) : blocks;
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onDone(null)}>
      <DialogContent closeLabel={labels.close} data-testid="reusable-picker">
        <DialogTitle>{labels.title}</DialogTitle>
        <DialogDescription>{labels.description}</DialogDescription>
        <div className="flex flex-col gap-1">
          <Label htmlFor={searchId}>{labels.search}</Label>
          <Input id={searchId} type="search" value={query} onChange={(event) => setQuery(event.target.value)} autoComplete="off" />
        </div>
        {shown.length === 0 ? (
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
