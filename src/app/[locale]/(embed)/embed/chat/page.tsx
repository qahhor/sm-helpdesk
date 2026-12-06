import { ALLOWED_FILE_EXTENSIONS, MAX_FILES_PER_MESSAGE } from '@/modules/hdt/api';
import { acceptOf } from '@/ui/ticket-status';
import { ChatTab } from '@/ui/widget/ChatTab';
import { WidgetFrame } from '@/ui/widget/WidgetFrame';

// "Чат" в панели виджета (веха C3, ТЗ 19.9, 19.14, CH-04). Данные приходят после обмена токена: страница на сервере не
// знает пользователя и не читает сессию.
export default function EmbedChatPage() {
  return (
    <WidgetFrame active="chat">
      <ChatTab accept={acceptOf(ALLOWED_FILE_EXTENSIONS)} maxFiles={MAX_FILES_PER_MESSAGE} />
    </WidgetFrame>
  );
}
