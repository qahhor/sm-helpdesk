import { getLocale, getTranslations } from 'next-intl/server';
import { localizedTitle } from '@/i18n/page-metadata';
import { redirect } from 'next/navigation';
import { chatView } from '@/modules/hdt/api/chat';
import { requireClientActor } from '@/modules/hdu/api';
import { unsentLabels } from '@/ui/chat/unsent-labels';
import { ChatStart } from './ChatStart';
import { PageTitle } from '@/ui/components/typography';

export const generateMetadata = localizedTitle('client.chat.title');

// "Чат с поддержкой" в портале (веха C3, ТЗ 19.9, CH-37; план C3, решения 2 и 3). Есть открытое обращение из чата:
// переход к нему (переписка, полоса чата, ответ без обновления страницы). Нет: поле первого сообщения.
export default async function ChatPage() {
  const client = await requireClientActor();
  const locale = await getLocale();
  const view = await chatView(client, {});
  if (view.ticket) redirect(`/${locale}/tickets/SUP-${view.ticket.number}`);
  const t = await getTranslations('client.chat');
  return (
    <>
      <PageTitle>{t('title')}</PageTitle>
      <ChatStart
        locale={locale}
        userId={client.actor.userId}
        labels={{
          intro: t('intro'),
          placeholder: t('placeholder'),
          send: t('send'),
          sending: t('sending'),
          errorSend: t('errors.send'),
          errorRate: t('errors.rateLimited'),
          unsent: unsentLabels(t),
        }}
      />
    </>
  );
}
