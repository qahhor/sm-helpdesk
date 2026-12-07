import type { UnsentLabels } from './unsent';

// Тексты пометки "не отправлено" (веха C7, поток Д) для страниц портала: переводчик пространства client.chat.

type Translate = (key: string) => string;

export function unsentLabels(t: Translate): UnsentLabels & { newRequest: string } {
  return {
    mark: t('unsent.mark'),
    waiting: t('unsent.waiting'),
    busy: t('unsent.busy'),
    sending: t('unsent.sending'),
    retry: t('unsent.retry'),
    offer: t('unsent.offer'),
    held: t('unsent.held'),
    send: t('unsent.send'),
    newRequest: t('unsent.newRequest'),
  };
}
