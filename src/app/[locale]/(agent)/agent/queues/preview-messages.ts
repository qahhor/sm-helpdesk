type Message = { type: 'message'; authorType: string; isInternal: boolean };

// Лента уже упорядочена от старых записей к новым. За пределами загруженной части ничего не предполагаем.
export function previewMessages<T extends Message | { type: 'event' }>(entries: readonly T[]) {
  const messages = entries.filter((entry): entry is Extract<T, Message> => entry.type === 'message');
  const last = messages.at(-1);
  if (!last) return [];
  const client = messages.findLast((entry) => !entry.isInternal && entry.authorType === 'client');
  return client && client !== last ? [client, last] : [last];
}
