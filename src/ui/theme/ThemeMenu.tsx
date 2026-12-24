'use client';

import { type ReactNode, useState } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/ui/components/dropdown-menu';
import { ICON_TRIGGER } from '@/ui/menu-trigger';
import { isTheme, type Theme, THEMES } from './theme';
import { chooseTheme } from './theme-client';
import { type AppearanceLabels, OPTIONS, setAppearance } from './appearance';
import type { ThemeLabels } from './ThemeSwitch';

/** Меню выбора темы. Подгружается при первом обращении к кнопке (ThemeSwitch) и сразу открыто. */
export default function ThemeMenu({ theme, labels, children }: { theme: Theme; labels: ThemeLabels; children: ReactNode }) {
  return (
    <DropdownMenu defaultOpen>
      <DropdownMenuTrigger aria-label={labels.label} title={labels.label} className={ICON_TRIGGER}>
        {children}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-label={labels.label} className="min-w-56">
        <DropdownMenuRadioGroup value={theme} onValueChange={(value) => isTheme(value) && chooseTheme(value)}>
          {THEMES.map((value) => (
            <DropdownMenuRadioItem key={value} value={value}>
              {labels[value]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {labels.appearance && <Appearance labels={labels.appearance} />}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// Меню монтируется только при открытии. Учитывается и текущая тема системы.
function Appearance({ labels }: { labels: AppearanceLabels }) {
  const root = document.documentElement;
  const palette = root.classList.contains('dark') ? 'darkPalette' : 'lightPalette';
  const [selected, setSelected] = useState(root.dataset[palette] ?? 'default');
  const [scale, setScale] = useState(root.dataset.uiSize ?? '0');
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuLabel>{labels.palette}</DropdownMenuLabel>
      <DropdownMenuRadioGroup aria-label={labels.palette} value={selected} onValueChange={(v) => {
        setAppearance(palette, v);
        setSelected(v);
      }}>
        {OPTIONS[palette].map((key) => (
          <DropdownMenuRadioItem key={key} value={key} onSelect={(event) => event.preventDefault()}>
            <span aria-hidden className="size-4 rounded-chip border border-input" data-palette-sample={key} />
            {labels[key]}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
      <DropdownMenuLabel>{labels.size}</DropdownMenuLabel>
      <DropdownMenuRadioGroup aria-label={labels.size} value={scale} onValueChange={(v) => {
        setAppearance('uiSize', v);
        setScale(v);
      }}>
        {OPTIONS.uiSize.map((step) => (
          <DropdownMenuRadioItem key={step} value={step} onSelect={(event) => event.preventDefault()}>
            {Math.round((1 + Number(step) / 12) * 100)}%
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </>
  );
}
