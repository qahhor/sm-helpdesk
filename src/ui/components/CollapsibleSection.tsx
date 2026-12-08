'use client';

import { ChevronDown } from 'lucide-react';
import { type ReactNode, useSyncExternalStore } from 'react';
import { cn } from '@/ui/cn';
import { SectionTitle } from './typography';

// Раздел, который сворачивается (план U1, принцип 3 "ширина отдаётся работе"; решение 0300): правая колонка
// обращения ("Сведения", "Подсказки", "Связи"), позже карточки RecordPage. Обычный details: сворачивается и без
// скриптов, поиск по странице и переход по якорю раскрывают его сами. Выбор сотрудника хранится на устройстве
// (localStorage, ключ задаёт экран): только признак "открыт", без данных клиентов. Сервер выбора не знает, поэтому
// первая отрисовка идёт по умолчанию, сохранённый выбор применяется после оживления.

const CHANGED = 'hub:collapsible';

function subscribe(onChange: () => void) {
  window.addEventListener('storage', onChange);
  window.addEventListener(CHANGED, onChange);
  return () => {
    window.removeEventListener('storage', onChange);
    window.removeEventListener(CHANGED, onChange);
  };
}

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function CollapsibleSection({
  id,
  title,
  defaultOpen = true,
  storageKey,
  className,
  children,
}: {
  id: string;
  title: string;
  defaultOpen?: boolean;
  /** Ключ состояния на устройстве. */
  storageKey: string;
  className?: string;
  children: ReactNode;
}) {
  const saved = useSyncExternalStore(
    subscribe,
    () => read(storageKey),
    () => null,
  );
  const open = saved === '1' ? true : saved === '0' ? false : defaultOpen;

  return (
    <details
      open={open}
      data-section={id}
      onToggle={(event) => {
        const now = event.currentTarget.open;
        if (now === open) return;
        try {
          window.localStorage.setItem(storageKey, now ? '1' : '0');
        } catch {
          // Хранилище закрыто (приватный режим): раздел просто не запомнит выбор.
        }
        window.dispatchEvent(new Event(CHANGED));
      }}
      className={cn('group/section rounded-card border border-border bg-card text-card-foreground', className)}
    >
      <summary className="flex min-h-control cursor-pointer list-none items-center justify-between gap-2 rounded-card px-4 py-2 outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <SectionTitle as="h2">{title}</SectionTitle>
        <ChevronDown className="size-4 shrink-0 text-secondary-foreground transition-transform group-open/section:rotate-180" aria-hidden />
      </summary>
      <div className="flex flex-col gap-4 border-t border-border p-4">{children}</div>
    </details>
  );
}
