'use client';

import { createContext, type ReactNode, useContext, useState } from 'react';

// Одна живая область страницы статьи (проход исправлений K3 и K4, находка U-M1): итог оценки и итог отправки комментария
// объявляются через неё, а не своими областями role="status". Пометки о языке статьи постоянны и живыми не являются.

const Announce = createContext<((text: string) => void) | null>(null);

export function LiveStatus({ children }: { children: ReactNode }) {
  const [text, setText] = useState('');
  return (
    <Announce.Provider value={setText}>
      {children}
      <p role="status" className="sr-only" data-testid="reader-live-status">
        {text}
      </p>
    </Announce.Provider>
  );
}

/** Объявить фразу в общей области страницы; null: страница без общей области, компонент объявляет сам. */
export function useAnnounce(): ((text: string) => void) | null {
  return useContext(Announce);
}
