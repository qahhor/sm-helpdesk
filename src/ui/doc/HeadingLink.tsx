'use client';

import { Check, Link2 } from 'lucide-react';
import { useState } from 'react';
import { useAnnounce } from '@/ui/reader/LiveStatus';

/**
 * "Скопировать ссылку на раздел" у заголовка h2 статьи (план IMP2, решение 7; находка P2-9 оценки 11.12.2026).
 * Клиентский островок: кнопка кладёт в буфер адрес страницы с якорем заголовка и объявляет итог через общую живую
 * область страницы (LiveStatus). Буфера нет (нет разрешения, старый браузер): адрес с якорем ставится в строку адреса,
 * его можно скопировать оттуда. Имя кнопки для экранного доступа: подпись и заголовок (aria-describedby).
 */
export function HeadingLink({ anchor, label, copied }: { anchor: string; label: string; copied: string }) {
  const announce = useAnnounce();
  const [done, setDone] = useState(false);
  const copy = async () => {
    const url = `${window.location.origin}${window.location.pathname}#${anchor}`;
    try {
      await navigator.clipboard.writeText(url);
      setDone(true);
      announce?.(copied);
    } catch {
      window.history.replaceState(null, '', `#${anchor}`);
    }
  };
  const Icon = done ? Check : Link2;
  return (
    <button
      type="button"
      data-heading-link=""
      aria-describedby={anchor}
      onClick={() => void copy()}
      onBlur={() => setDone(false)}
      className="inline-flex size-control-small shrink-0 items-center justify-center rounded-control text-muted-foreground outline-none hover:text-link focus-visible:ring-2 focus-visible:ring-ring print:hidden"
    >
      <Icon className="size-4" aria-hidden />
      <span className="sr-only">{label}</span>
    </button>
  );
}
