'use client';

import { Search, Settings } from 'lucide-react';
import { Link, usePathname } from '@/i18n/navigation';
import { runHotkey } from '@/ui/hotkeys/bus';
import { HEADER_ICON } from '@/ui/header-triggers';
import { isUnder } from './nav-match';

// Значки справа в тёмной панели рабочего места (план U1, решения 1 и 3; решение 0299): поиск открывает ту же палитру
// команд, что Ctrl+K и F2; шестерёнка ведёт в настройки (admin и care). Ниже 1024 px значков нет: оба пункта в меню
// "Разделы", чтобы панель помещалась в экран телефона. От 1280 px поиск выглядит полем "Поиск и команды Ctrl K", как на
// холсте (метка М0; сверка 14.12, решение 0389 п. 30): кнопка та же, подпись видна, а не только в подсказке.

export function PaletteButton({ label, title, keys }: { label: string; title: string; keys: string }) {
  return (
    <button
      type="button"
      title={title}
      aria-haspopup="dialog"
      aria-keyshortcuts="Control+K F2"
      data-palette-field=""
      className={`${HEADER_ICON} max-laptop:hidden desktop:me-2 desktop:w-auto desktop:min-w-56 desktop:justify-start desktop:gap-2 desktop:bg-header-foreground/10 desktop:px-3`}
      onClick={() => runHotkey('palette.open')}
    >
      <Search className="size-5 shrink-0" aria-hidden />
      {/* Имя кнопки берётся из видимой подписи (axe label-content-name-mismatch): ниже 1280 px подпись только для
          программ экранного доступа. */}
      <span className="text-sm text-header-foreground/80 max-desktop:sr-only">{label}</span>
      <kbd className="ms-auto rounded-control border border-header-foreground/30 px-1.5 font-sans text-xs text-header-foreground/80 max-desktop:hidden">
        {keys}
      </kbd>
    </button>
  );
}

export function SettingsLink({ href, match, label }: { href: string; match: string; label: string }) {
  const current = isUnder(usePathname(), match);
  return (
    <Link href={href} aria-label={label} title={label} aria-current={current ? 'page' : undefined} className={`${HEADER_ICON} max-laptop:hidden`}>
      <Settings className="size-5" aria-hidden />
    </Link>
  );
}
