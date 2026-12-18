import { getLocale, getTranslations } from 'next-intl/server';
import { localizedTitle } from '@/i18n/page-metadata';
import { redirect } from 'next/navigation';
import { Link } from '@/i18n/navigation';
import { chatView } from '@/modules/hdt/api/chat';
import { clientChatEnabled, requireClientActor } from '@/modules/hdu/api';
import { TezMark } from '@/ui/brand/TezMark';
import { Button } from '@/ui/components/button';
import { unsentLabels } from '@/ui/chat/unsent-labels';
import { chatFirstBody } from '../describe-href';
import { ChatStart } from './ChatStart';
import { PageTitle } from '@/ui/components/typography';

export const generateMetadata = localizedTitle('client.chat.title');

// "Чат с поддержкой" в портале (веха C3, ТЗ 19.9, CH-37; план C3, решения 2 и 3). Есть открытое обращение из чата:
// переход к нему (переписка, полоса чата, ответ без обновления страницы). Нет: поле первого сообщения.
// Чат не включён организации (решение 0304): страница объясняет это и ведёт к форме обращения, а не переадресует молча:
// человек пришёл по закладке или ссылке и должен понять, почему чата нет.
export default async function ChatPage({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const client = await requireClientActor();
  const locale = await getLocale();
  const t = await getTranslations('client.chat');
  const home = await getTranslations('client.home');
  if (!(await clientChatEnabled(client.actor)))
    return (
      <>
        <PageTitle>{t('title')}</PageTitle>
        <div className="flex flex-col gap-3" data-testid="chat-disabled">
          <p className="text-secondary-foreground">{t('disabled')}</p>
          <Button asChild className="self-start">
            <Link href="/tickets/new">{t('disabledAction')}</Link>
          </Button>
        </div>
      </>
    );
  const view = await chatView(client, {});
  if (view.ticket) redirect(`/${locale}/tickets/SUP-${view.ticket.number}`);
  return (
    <section className="mx-auto flex w-full max-w-2xl flex-col gap-5 rounded-card bg-card p-4 shadow-hairline tablet:p-6">
      <PageTitle>{t('title')}</PageTitle>
      <div className="flex items-start gap-3">
        <TezMark size={40} />
        <p className="rounded-card rounded-ss-none bg-selected px-4 py-3 text-selected-foreground">{t('intro')}</p>
      </div>
      <ChatStart
        initialBody={chatFirstBody((await searchParams).q)}
        locale={locale}
        userId={client.actor.userId}
        labels={{
          example: home('example'),
          placeholder: t('placeholder'),
          send: t('send'),
          sending: t('sending'),
          errorSend: t('errors.send'),
          errorRate: t('errors.rateLimited'),
          unsent: unsentLabels(t),
        }}
      />
    </section>
  );
}
