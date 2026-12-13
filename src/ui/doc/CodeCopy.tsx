'use client';

import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { useAnnounce } from '@/ui/reader/LiveStatus';

/**
 * Кнопка "Скопировать" у блока кода (DOC1-1, решение 0490). Клиентский островок по образцу HeadingLink: текст кода
 * приходит готовой строкой из проверенного документа, кладётся в буфер без сети; итог объявляет общая живая область
 * страницы (LiveStatus), если она есть. Буфера нет (нет разрешения, старый браузер): кнопка ничего не меняет, код
 * можно выделить вручную. Через 2 секунды кнопка возвращается к прежнему виду.
 */
export function CodeCopy({ text, label, copied }: { text: string; label: string; copied: string }) {
  const announce = useAnnounce();
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      announce?.(copied);
      window.setTimeout(() => setDone(false), 2000);
    } catch {
      setDone(false);
    }
  };
  const Icon = done ? Check : Copy;
  return (
    <button
      type="button"
      data-code-copy=""
      onClick={() => void copy()}
      className="inline-flex min-h-control-small shrink-0 items-center gap-1 rounded-control px-2 text-muted-foreground outline-none hover:text-link focus-visible:ring-2 focus-visible:ring-ring print:hidden"
    >
      <Icon className="size-4" aria-hidden />
      <span>{done ? copied : label}</span>
    </button>
  );
}
