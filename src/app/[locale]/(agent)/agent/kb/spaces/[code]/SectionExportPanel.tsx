'use client';

import { type ComponentProps, useState } from 'react';
import { DisclosureSummary } from '@/ui/components/DisclosureSummary';
import { ExportControls } from '@/ui/reader/ExportControls';

// Выгрузка раздела в дереве пространства (веха K7; приёмка KA). Форма выгрузки с выбором формата появляется, только
// когда пункт раскрыт: иначе у каждого раздела стоял бы свой выбор, и при сотне разделов страница снова тяжелела бы
// (решение 0244, часть 4; kb-spaces.spec.ts "the sections tree grows linearly").

type Labels = ComponentProps<typeof ExportControls>['labels'];

export function SectionExportPanel({ number, locale, summary, labels }: { number: number; locale: ComponentProps<typeof ExportControls>['locale']; summary: string; labels: Labels }) {
  const [open, setOpen] = useState(false);
  return (
    // После первого раскрытия форма остаётся смонтированной: закрытие пункта не теряет запущенную выгрузку и ссылку
    // "Скачать" (независимая проверка KA).
    <details onToggle={(event) => event.currentTarget.open && setOpen(true)}>
      <DisclosureSummary className="text-sm text-link">{summary}</DisclosureSummary>
      {open && <ExportControls target="section" number={number} locale={locale} labels={labels} />}
    </details>
  );
}
