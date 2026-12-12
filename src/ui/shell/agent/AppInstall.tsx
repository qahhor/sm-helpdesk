'use client';

import { useEffect } from 'react';

// Установка рабочего места как приложения (план CMP1-2, решение 0351): регистрация сервис-воркера с областью
// /{язык}/agent (в неё входит и главная рабочего места). Только в сборке: в режиме разработки файлы сборки без хеша, кеш показывал бы старый код.
export function AppInstall({ locale }: { locale: string }) {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/sw.js', { scope: `/${locale}/agent` }).catch(() => undefined);
  }, [locale]);
  return null;
}
