'use client';

import { type DragEvent, type ReactNode, useRef, useState } from 'react';
import { cn } from '@/ui/cn';

// План HDK3, А7: файл, брошенный на базу или раздел дерева, сразу уходит в импорт этого места. Место берётся из
// data-space и data-section строки дерева. Права и вид файла проверяет сервер; без мыши тот же путь открывает ссылка
// "Импорт сюда" под деревом.

const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files');

export function ImportDrop({ locale, sections, labels, children }: {
  locale: string;
  /** Базы, куда сотрудник может импортировать: разделы по номерам. */
  sections: Record<string, Record<string, string>>;
  labels: { hint: string; starting: string };
  children: ReactNode;
}) {
  const form = useRef<HTMLFormElement>(null);
  const [over, setOver] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const placeOf = (event: DragEvent) => {
    const target = event.target instanceof Element ? event.target : null;
    const space = target?.closest<HTMLElement>('[data-space]')?.dataset.space;
    if (!space || !sections[space]) return null;
    const row = target?.closest<HTMLElement>('[data-section]');
    const number = row?.dataset.section;
    return { space, section: number ? (sections[space][number] ?? '') : '', name: (row ?? target?.closest('[data-space]'))?.querySelector('a > span')?.textContent ?? '' };
  };
  return (
    <div
      className={cn('flex flex-col gap-3 rounded-control', over !== null && 'ring-2 ring-ring')}
      data-testid="kb-import-drop"
      onDragOver={(event) => {
        const place = hasFiles(event) && !sending ? placeOf(event) : null;
        setOver(place?.name ?? null);
        if (place) event.preventDefault();
      }}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setOver(null);
      }}
      onDrop={(event) => {
        const place = hasFiles(event) && !sending ? placeOf(event) : null;
        setOver(null);
        const fields = form.current;
        if (!place || !fields || event.dataTransfer.files.length !== 1) return;
        event.preventDefault();
        (fields.elements.namedItem('upload') as HTMLInputElement).files = event.dataTransfer.files;
        (fields.elements.namedItem('spaceCode') as HTMLInputElement).value = place.space;
        (fields.elements.namedItem('sectionId') as HTMLInputElement).value = place.section;
        setSending(true);
        fields.submit();
      }}
    >
      {children}
      <form ref={form} method="post" action="/api/kb/imports" encType="multipart/form-data" hidden>
        <input type="hidden" name="returnLocale" value={locale} />
        <input type="hidden" name="locale" value={locale} />
        <input type="hidden" name="source" value="file" />
        <input type="hidden" name="spaceCode" defaultValue="" />
        <input type="hidden" name="sectionId" defaultValue="" />
        <input type="file" name="upload" tabIndex={-1} aria-hidden />
      </form>
      <p role="status" className="px-3 text-sm text-muted-foreground wrap-anywhere">{sending ? labels.starting : over ? `${labels.hint} ${over}` : ''}</p>
    </div>
  );
}
