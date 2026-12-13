// Сервис-воркер рабочего места сотрудника (план CMP1-2, решение 0351). Регистрируется только страницами рабочего
// места с областью /{язык}/agent (без косой черты: в неё входит и главная /{язык}/agent). Кеширует только по белому
// списку файлы сборки (/_next/static/, имена с хешем) и файлы бренда (/brand/). Страницы, /api/*, действия сервера,
// вложения и всё остальное идут только в сеть и в кеш не попадают: данные клиентов на телефоне сотрудника не хранятся
// (CLAUDE.md). Кеши очищает страница входа сотрудника (AppCacheClear).
'use strict';

const CACHE = 'hub-static-v1';
const CACHE_PREFIX = 'hub-';
const ALLOWED = [/^\/_next\/static\//, /^\/brand\//];

/** Можно ли положить ответ на запрос в кеш: тот же адрес портала, GET, путь из белого списка. */
function hubCacheable(request, origin) {
  if (request.method !== 'GET') return false;
  const url = new URL(request.url);
  if (url.origin !== origin) return false;
  if (request.headers && request.headers.get && (request.headers.get('next-action') || request.headers.get('rsc'))) return false;
  return ALLOWED.some((rule) => rule.test(url.pathname));
}
self.hubCacheable = hubCacheable;

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (!hubCacheable(request, self.location.origin)) return;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const hit = await cache.match(request);
      if (hit) return hit;
      const response = await fetch(request);
      const store = response.headers.get('cache-control') || '';
      if (response.ok && response.type === 'basic' && !store.includes('no-store') && !store.includes('private')) await cache.put(request, response.clone());
      return response;
    }),
  );
});
