import type { UnsentLabels } from '@/ui/chat/unsent';
import type { WidgetLabels } from './session';

// Тексты пометки "не отправлено" в виджете (веха C7, поток Д): пространство client.chat приходит как chat.*.

export function unsentWidgetLabels(l: WidgetLabels): UnsentLabels {
  return {
    mark: l['chat.unsent.mark'] ?? '',
    waiting: l['chat.unsent.waiting'] ?? '',
    busy: l['chat.unsent.busy'] ?? '',
    sending: l['chat.unsent.sending'] ?? '',
    retry: l['chat.unsent.retry'] ?? '',
    offer: l['chat.unsent.offer'] ?? '',
    held: l['chat.unsent.held'] ?? '',
    send: l['chat.unsent.send'] ?? '',
  };
}
