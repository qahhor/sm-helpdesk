'use client';

import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/ui/components/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/ui/components/dropdown-menu';
import { Input } from '@/ui/components/input';
import type { MacroMenuEntry, MacroMenuLabels } from './MacroMenu';

// Само меню макросов (Radix с расчётом места на экране). В первый экран страницы обращения не входит: его подгружает
// MacroMenu, когда сотрудник навёл указатель, перешёл на кнопку с клавиатуры или нажал её (аудит 06.12.2026, П6).
// У пункта вторая строка: что сделает макрос (HDW1, Б5). Когда макросов больше FILTER_FROM, над списком поле отбора
// по части названия (HDW1, У6).

/** С какого числа макросов над списком появляется поле отбора. */
const FILTER_FROM = 9;

export type MacroMenuContentProps = {
  macros: MacroMenuEntry[];
  labels: MacroMenuLabels;
  pending: boolean;
  /** Меню открыто сразу: кнопку нажали до загрузки кода. */
  opened: boolean;
  onRun: (macro: MacroMenuEntry) => void;
};

export default function MacroMenuContent({ macros, labels, pending, opened, onRun }: MacroMenuContentProps) {
  const [query, setQuery] = useState('');
  const needle = query.trim().toLocaleLowerCase();
  const shown = needle ? macros.filter((macro) => macro.name.toLocaleLowerCase().includes(needle)) : macros;
  return (
    // Не модальное: страница под открытым меню остаётся доступной программам экранного доступа.
    <DropdownMenu modal={false} defaultOpen={opened} onOpenChange={(open) => !open && setQuery('')}>
      <DropdownMenuTrigger asChild>
        <Button variant="secondary" size="small" className="self-start" disabled={pending}>
          {pending ? labels.busy : labels.open}
          <ChevronDown className="size-4" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-96 max-w-sm overflow-y-auto">
        <DropdownMenuLabel>{labels.list}</DropdownMenuLabel>
        {macros.length >= FILTER_FROM && (
          <div className="px-2 pb-2">
            <Input
              type="search"
              aria-label={labels.filter}
              placeholder={labels.filter}
              value={query}
              maxLength={120}
              data-macro-filter
              onChange={(event) => setQuery(event.target.value)}
              // Буквы идут в поле, а не в поиск пункта меню по первой букве; стрелка вниз уводит к пунктам.
              onKeyDown={(event) => {
                if (event.key !== 'ArrowDown' && event.key !== 'Escape' && event.key !== 'Tab') event.stopPropagation();
              }}
            />
          </div>
        )}
        {shown.length === 0 && <p className="px-2 py-1.5 text-sm text-muted-foreground">{labels.filterEmpty}</p>}
        {shown.map((macro) => (
          <DropdownMenuItem key={macro.macroId} onSelect={() => onRun(macro)} className="flex-col items-start gap-0">
            <span>{macro.name}</span>
            {macro.summary && (
              <span className="text-xs text-muted-foreground" data-macro-summary>
                {macro.summary}
              </span>
            )}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
