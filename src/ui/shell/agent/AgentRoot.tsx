'use client';

import { type ReactNode, useSyncExternalStore } from 'react';

// Ниже 1024 px рабочее место переходит в упрощённый вид (слой планшета Smartup Web).
// Признак data-layout="compact" на корне читают экраны, которым нужна другая раскладка.
const COMPACT = '(max-width: 1023px)';

function subscribe(onChange: () => void) {
  const media = window.matchMedia(COMPACT);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

/** keyHints: подсказки клавиш видны (выключатель в профиле, план U2, шаг U2-4б). */
export function AgentRoot({ children, keyHints = true }: { children: ReactNode; keyHints?: boolean }) {
  const compact = useSyncExternalStore(
    subscribe,
    () => window.matchMedia(COMPACT).matches,
    () => false,
  );
  return (
    <div
      data-zone="agent"
      data-layout={compact ? 'compact' : undefined}
      data-key-hints={keyHints ? 'on' : 'off'}
      className="flex min-h-dvh flex-col bg-background text-base text-foreground"
    >
      {children}
    </div>
  );
}
