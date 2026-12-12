'use client';

import { useEffect } from 'react';

// Установка рабочего места как приложения (план CMP1-2, решение 0351). Код только рабочего места и входа сотрудника:
// в общие с кабинетом клиента и виджетом модули он не попадает (бюджет скриптов 170 КБ, ТЗ 8.9).

/** Префикс кешей сервис-воркера (public/sw.js). */
const CACHE_PREFIX = 'hub-';

/**
 * Регистрация сервис-воркера с областью /{язык}/agent (в неё входит и главная рабочего места) и число непрочитанных
 * на значке установленного приложения, пока оно открыто (Badging API, без Web Push). Число берётся у колокольчика
 * (data-unread). Только в сборке: в режиме разработки файлы сборки без хеша, кеш показывал бы старый код.
 */
export function AppInstall({ locale }: { locale: string }) {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/sw.js', { scope: `/${locale}/agent` }).catch(() => undefined);
  }, [locale]);
  useEffect(() => {
    if (!('setAppBadge' in navigator)) return;
    const show = () => {
      const count = Number(document.querySelector('[data-unread]')?.getAttribute('data-unread') ?? 0);
      (count > 0 ? navigator.setAppBadge(count) : navigator.clearAppBadge()).catch(() => undefined);
    };
    show();
    const observer = new MutationObserver(show);
    observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-unread'] });
    return () => observer.disconnect();
  }, []);
  return null;
}

/**
 * Страница входа сотрудника очищает кеши сервис-воркера: сюда ведут и выход, и истёкший срок бездействия. В кешах
 * только файлы сборки и бренда, данных нет; очистка нужна, чтобы на чужом телефоне после выхода не оставалось ничего.
 */
export function AppCacheClear() {
  useEffect(() => {
    if (typeof caches === 'undefined') return;
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith(CACHE_PREFIX)).map((key) => caches.delete(key))))
      .catch(() => undefined);
  }, []);
  return null;
}
