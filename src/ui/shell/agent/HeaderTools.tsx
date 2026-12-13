'use client';

import { Search, Settings } from 'lucide-react';
import { Link, usePathname } from '@/i18n/navigation';
import { runHotkey } from '@/ui/hotkeys/bus';
import { HEADER_ICON } from '@/ui/header-triggers';
import { isUnder } from './nav-match';

// Значки справа в тёмной панели рабочего места (план U1, решения 1 и 3; решение 0299): поиск открывает ту же палитру
// команд, что Ctrl+K и F2; шестерёнка ведёт в настройки (admin и care). Ниже 1024 px значков нет: оба пункта в меню
// "Разделы", чтобы панель помещалась в экран телефона.

export function PaletteButton({ label, title }: { label: string; title: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={title}
      aria-haspopup="dialog"
      aria-keyshortcuts="Control+K F2"
      className={`${HEADER_ICON} max-laptop:hidden`}
      onClick={() => runHotkey('palette.open')}
    >
      <Search className="size-5" aria-hidden />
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
