import { BookOpen, ChevronRight, Clock3, Headphones, LockKeyhole, MessagesSquare, ScrollText, TriangleAlert } from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { localizedTitle } from '@/i18n/page-metadata';
import { redirect } from 'next/navigation';
import { Link } from '@/i18n/navigation';
import { assistantAnswersFirst } from '@/modules/hda/api/eligibility';
import { ALLOWED_FILE_EXTENSIONS, MAX_FILES_PER_MESSAGE } from '@/modules/hdt/api';
import { chatView } from '@/modules/hdt/api/chat';
import { clientChatEnabled, requireClientActor } from '@/modules/hdu/api';
import { TezMark } from '@/ui/brand/TezMark';
import { Button } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { PageTitle, SectionTitle } from '@/ui/components/typography';
import { unsentLabels } from '@/ui/chat/unsent-labels';
import { chatFirstBody } from '../describe-href';
import { offHoursText, supportHoursText } from '../expect-view';
import { acceptOf } from '../tickets/status';
import { messageFileLabels } from './file-labels';
import { ChatStart } from './ChatStart';

export const generateMetadata = localizedTitle('client.chat.title');

// CH-36, CH-37. Открытый чат продолжается в том же обращении в обоих режимах.
export default async function ChatPage({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const client = await requireClientActor();
  const locale = await getLocale();
  const t = await getTranslations('client.chat');
  const initialBody = chatFirstBody((await searchParams).q);
  if (!(await clientChatEnabled(client.actor)))
    return (
      <Card className="flex flex-col gap-4 p-5" data-testid="chat-disabled">
        <PageTitle>{t('title')}</PageTitle>
        <p className="text-secondary-foreground">{t('disabled')}</p>
        <Button asChild className="self-start">
          <Link href={initialBody ? '/tickets/new?' + new URLSearchParams({ q: initialBody }) : '/tickets/new'}>{t('disabledAction')}</Link>
        </Button>
      </Card>
    );
  const view = await chatView(client, { state: '1' });
  if (view.ticket) {
    const question = initialBody.trim() ? `?${new URLSearchParams({ fromChat: initialBody })}#field-body` : '';
    redirect(`/${locale}/tickets/SUP-${view.ticket.number}${question}`);
  }
  const [c, tickets, ai, hours, offHours, files] = await Promise.all([
    getTranslations('client'), getTranslations('client.tickets'), assistantAnswersFirst(client),
    supportHoursText(client), offHoursText(client), messageFileLabels(),
  ]);
  const shortcuts = [
    { href: '/tickets?scope=mine', icon: ScrollText, label: c('home.myTickets') },
    { href: '/help', icon: BookOpen, label: c('help.link') },
    { href: '/problems', icon: TriangleAlert, label: c('problems.homeLink') },
  ];
  return (
    <div data-wide className="grid grid-cols-1 items-start gap-5 laptop:grid-cols-[minmax(0,1fr)_var(--spacing-home-side)] laptop:gap-x-6">
      <Card className="min-w-0">
        <div className="flex items-center gap-3 border-b border-border p-4 tablet:px-5">
          <span className="inline-flex size-section-head-icon shrink-0 items-center justify-center rounded-card bg-selected text-link">
            <MessagesSquare aria-hidden className="size-6" />
          </span>
          <PageTitle className="wrap-anywhere">{t('title')}</PageTitle>
        </div>
        <div className="flex items-start gap-3 border-x border-border bg-card-soft p-4 tablet:p-5">
          {ai ? <TezMark size={40} inCircle /> : (
            <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-chip bg-card text-link shadow-hairline">
              <Headphones aria-hidden className="size-5" />
            </span>
          )}
          <div className="flex min-w-0 flex-col gap-2">
            <p className="text-sm font-semibold">{ai ? c('tez.signature') : t('compose.team')}</p>
            <div className="flex flex-col gap-2 rounded-card rounded-ss-none bg-card px-4 py-3 shadow-hairline">
              <p>{t('compose.welcome')}</p>
              {ai && <p className="text-sm text-secondary-foreground">{t('intro')}</p>}
              {offHours && <p className="text-sm text-secondary-foreground">{offHours}</p>}
            </div>
          </div>
        </div>
        <ChatStart
          initialBody={initialBody}
          locale={locale}
          userId={client.actor.userId}
          orgId={client.actor.orgId}
          accept={acceptOf(ALLOWED_FILE_EXTENSIONS)}
          maxFiles={MAX_FILES_PER_MESSAGE}
          labels={{
            example: c('home.example'),
            placeholder: t('placeholder'),
            send: t('send'),
            sending: t('sending'),
            errorSend: t('errors.send'),
            errorRate: t('errors.rateLimited'),
            fileUnavailable: tickets('errors.file_unavailable'),
            unsent: unsentLabels(t),
            restored: tickets('page.restored'),
            addQuestion: t('compose.append'),
            shortcut: tickets('page.shortcut'),
            busy: tickets('files.busy'),
            removeFailed: t('compose.removeFailed'),
            keepOpen: t('compose.keepOpen'),
            files,
          }}
        />
      </Card>
      <aside className="flex min-w-0 flex-col gap-4">
        <Card className="flex flex-col gap-4 p-4">
          <SectionTitle>{t('compose.service')}</SectionTitle>
          {[
            { Icon: LockKeyhole, text: t('compose.privacy') },
            { Icon: ScrollText, text: t('compose.saved') },
            { Icon: Clock3, text: hours },
          ].map(({ Icon, text }) => text && (
            <p className="flex gap-3 text-sm text-secondary-foreground" key={text}>
              <Icon className="size-5 shrink-0 text-link" aria-hidden />{text}
            </p>
          ))}
        </Card>
        <Card className="p-2">
          <ul className="divide-y divide-border">
            {shortcuts.map(({ href, icon: Icon, label }) => (
              <li key={href}>
                <Link href={href} className="group flex min-h-control items-center gap-3 rounded-control px-2 py-3 text-sm font-semibold outline-none hover:bg-card-soft hover:text-link focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                  <Icon aria-hidden className="size-5 shrink-0 text-link" />{label}
                  <ChevronRight aria-hidden className="ms-auto size-4 shrink-0 text-muted-foreground group-hover:text-link" />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      </aside>
    </div>
  );
}
