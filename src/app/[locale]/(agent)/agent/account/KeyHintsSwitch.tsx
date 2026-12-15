'use client';

import { useId, useState } from 'react';
import { KEY_HINTS_COOKIE, KEY_HINTS_COOKIE_MAX_AGE, keyHintsCookieName } from '@/ui/key-hints';

/**
 * Выключатель подсказок клавиш в профиле (план U2, шаг U2-4б; решение 0384; РМ32 листа UX). Выбор в куке на год,
 * применяется сразу: признак data-key-hints на корне рабочего места.
 */
export function KeyHintsSwitch({ initial, labels }: { initial: boolean; labels: { label: string; hint: string } }) {
  const [on, setOn] = useState(initial);
  const hintId = useId();
  const change = (next: boolean) => {
    setOn(next);
    const https = window.location.protocol === 'https:';
    document.cookie = `${keyHintsCookieName(https)}=${next ? 'on' : 'off'}; path=/; max-age=${KEY_HINTS_COOKIE_MAX_AGE}; samesite=lax${https ? '; secure' : ''}`;
    // Прежняя кука без приставки не должна перебивать выбор.
    if (https) document.cookie = `${KEY_HINTS_COOKIE}=; path=/; max-age=0; samesite=lax; secure`;
    document.querySelector('[data-zone="agent"]')?.setAttribute('data-key-hints', next ? 'on' : 'off');
  };
  return (
    <div className="flex flex-col gap-1">
      <label className="inline-flex min-h-control items-center gap-3 text-sm">
        <input type="checkbox" checked={on} onChange={(event) => change(event.target.checked)} aria-describedby={hintId} className="size-5 shrink-0 accent-primary" />
        {labels.label}
      </label>
      <p id={hintId} className="text-xs text-muted-foreground">
        {labels.hint}
      </p>
    </div>
  );
}
