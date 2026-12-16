// Ключ черновика на устройстве (решение 0026 пункт 8): пользователь и место. Отдельный файл без React, чтобы ключ
// могли собирать и серверные модули страниц (HDW1: свойства редакторов правил и макросов), а не только клиент.

export const DRAFT_PREFIX = 'hub:draft:';

export const draftKey = (userId: string, scope: string): string => `${DRAFT_PREFIX}${userId}:${scope}`;
