'use client';

import { ChevronDown } from 'lucide-react';
import { Button } from '@/ui/components/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/ui/components/dropdown-menu';
import type { MacroMenuLabels } from './MacroMenu';

// Само меню макросов (Radix с расчётом места на экране). В первый экран страницы обращения не входит: его подгружает
// MacroMenu, когда сотрудник навёл указатель, перешёл на кнопку с клавиатуры или нажал её (аудит 06.12.2026, П6).

export type MacroMenuContentProps = {
  macros: { macroId: string; name: string }[];
  labels: MacroMenuLabels;
  pending: boolean;
  /** Меню открыто сразу: кнопку нажали до загрузки кода. */
  opened: boolean;
  onRun: (macroId: string) => void;
};

export default function MacroMenuContent({ macros, labels, pending, opened, onRun }: MacroMenuContentProps) {
  return (
    // Не модальное: страница под открытым меню остаётся доступной программам экранного доступа.
    <DropdownMenu modal={false} defaultOpen={opened}>
      <DropdownMenuTrigger asChild>
        <Button variant="secondary" size="small" className="self-start" disabled={pending}>
          {pending ? labels.busy : labels.open}
          <ChevronDown className="size-4" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 overflow-y-auto">
        <DropdownMenuLabel>{labels.list}</DropdownMenuLabel>
        {macros.map((macro) => (
          <DropdownMenuItem key={macro.macroId} onSelect={() => onRun(macro.macroId)}>
            {macro.name}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
