import { localizedTitle } from '@/i18n/page-metadata';
import { randomUUID } from 'node:crypto';
import { cookies } from 'next/headers';
import { getLocale, getTranslations } from 'next-intl/server';
import { BookOpen, ChevronRight, Lightbulb, type LucideIcon, Megaphone, TriangleAlert } from 'lucide-react';
import { getClientDates } from '@/i18n/dates';
import type { Locale } from '@/i18n/locales';
import { ideaOfMonth } from '@/modules/hdi/api/board';
import { ideaRef } from '@/modules/hdi/api/constants';
import { listTickets } from '@/modules/hdt/api';
import { clientChatEnabled, hintsPending, requireClientActor } from '@/modules/hdu/api';
import { Link } from '@/i18n/navigation';
import { AnnouncementBanners } from '../announcements-view';
import { Button } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { IDEA_STATUS_TONE } from '../../idea-status';
import { dismissHintsAction } from '../actions';
import { DescribeBox } from '../DescribeBox';
import { offHoursText } from '../expect-view';
import { HintsSeen } from '../HintsSeen';
import { TicketList } from '../tickets/TicketList';
import { TAP_LINK } from '@/ui/tap';
import { cn } from '@/ui/cn';
import { PageTitle, SectionTitle } from '@/ui/components/typography';
import { HINTS_FOLDED_COOKIE, hintsView } from '@/ui/shell/client/nav-config';

export const generateMetadata = localizedTitle('client.home.title');

// Главная кабинета клиента (ТЗ 8.3; план U1, решения 4 и 10; решение 0302). Одно главное действие (UX-C-01): поле
// "Опишите проблему или вопрос" с подсказкой решений и кнопкой "Сообщить о проблеме"; рядом "Чат с поддержкой" и
// строка "чего ждать" вне рабочего времени (UX-C-04). На компьютере две колонки: слева действия, справочные блоки и
// подсказки, справа "Мои обращения" и "Идея месяца". На телефоне одна колонка в порядке разметки: действие, "Мои
// обращения", блоки. Подсказки первого входа (UX-C-14) раскрыты при первом показе на устройстве, потом одной строкой.
// Блок "Идея месяца" (план M7, задача 5) без скриптов.
export default async function ClientHomePage() {
  const client = await requireClientActor();
  const t = await getTranslations('client');
  const d = await getClientDates();
  const locale = (await getLocale()) as Locale;
  const ti = await getTranslations('client.ideas');
  const tp = await getTranslations('client.problems');
  const ts = await getTranslations('client.tickets.new.suggest');
  const [recent, pending, month, offHours, chatEnabled] = await Promise.all([
    listTickets(client, { scope: 'mine' }),
    hintsPending(client),
    ideaOfMonth(client, { locale }),
    offHoursText(client),
    clientChatEnabled(client.actor),
  ]);
  const hints = hintsView({ pending, folded: (await cookies()).get(HINTS_FOLDED_COOKIE)?.value === '1' });
  const items = recent.items.slice(0, 3);
  const blocks: { href: string; title: string; text: string; icon: LucideIcon }[] = [
    { href: '/help', title: t('help.link'), text: t('home.blocks.help'), icon: BookOpen },
    { href: '/problems', title: tp('homeLink'), text: t('home.blocks.problems'), icon: TriangleAlert },
    { href: '/announcements', title: tp('announcementsLink'), text: t('home.blocks.announcements'), icon: Megaphone },
    { href: '/ideas/new', title: t('home.idea'), text: t('home.blocks.idea'), icon: Lightbulb },
  ];
  return (
    <div data-wide className="grid grid-cols-1 items-start gap-6 laptop:grid-cols-2 laptop:grid-rows-[auto_1fr] laptop:gap-x-8">
      <section aria-labelledby="home-title" className="flex min-w-0 flex-col gap-4 laptop:col-start-1 laptop:row-start-1">
        <PageTitle id="home-title">{t('home.title')}</PageTitle>
        <DescribeBox
          sessionId={randomUUID()}
          note={offHours}
          labels={{
            label: t('home.describe'),
            hint: t('home.describeHint'),
            report: t('home.report'),
            // Кнопка чата только организации, которой чат включён (решение 0304).
            chat: chatEnabled ? t('chat.title') : null,
            suggest: { title: ts('title'), exact: ts('exact'), notHelped: ts('notHelped') },
          }}
        />
      </section>

      <div className="flex min-w-0 flex-col gap-6 laptop:col-start-2 laptop:row-span-2 laptop:row-start-1">
        <Card>
          {items.length === 0 ? (
            <EmptyState withTez title={t('home.myTickets')} text={t('tickets.empty')} />
          ) : (
            <>
              <div className="flex items-center justify-between px-4 pt-4">
                <SectionTitle>{t('home.myTickets')}</SectionTitle>
                <Link href="/tickets?scope=mine" className={cn(TAP_LINK, 'min-w-11 justify-center text-sm text-link underline-offset-2 hover:underline')}>
                  {t('home.all')}
                </Link>
              </div>
              <TicketList
                items={items.map((item) => ({
                  number: item.number,
                  title: item.title,
                  status: item.status,
                  statusLabel: t(`tickets.statuses.${item.status}`),
                  when: d.relative(item.modifiedOn),
                  privateLabel: item.visibility === 'private' ? t('tickets.list.private') : null,
                }))}
              />
            </>
          )}
        </Card>
        {month && (
          <section aria-labelledby="idea-of-month" className="flex flex-col gap-2" data-testid="idea-of-month">
            <SectionTitle id="idea-of-month">{ti('month.title')}</SectionTitle>
            <Link href={`/ideas/${month.card.number}`} className="flex gap-3 rounded-card border border-border bg-card p-3 hover:bg-card-soft">
              <span className="flex min-w-control flex-col items-center font-semibold tabular-nums" aria-label={ti('board.votes', { count: month.card.score })}>
                <span aria-hidden="true">^</span>
                <span aria-hidden="true">{month.card.score}</span>
              </span>
              <span className="flex min-w-0 flex-col gap-1">
                <span className="break-words font-semibold text-link">{month.card.title}</span>
                <span className="text-sm text-secondary-foreground">
                  {ideaRef(month.card.number)}
                  {month.card.isMachine ? ` · ${ti('machine')}` : ''}
                </span>
                <StatusLabel tone={IDEA_STATUS_TONE[month.card.status]} className="self-start">
                  {ti(`statuses.${month.card.status}`)}
                </StatusLabel>
              </span>
            </Link>
          </section>
        )}
      </div>

      <div className="flex min-w-0 flex-col gap-6 laptop:col-start-1 laptop:row-start-2">
        {/* Объявления модуля на главной видят все клиенты (решение 24): портал не знает, какими модулями пользуется клиент. */}
        <AnnouncementBanners client={client} only="module" />
        {/* Справка, известные проблемы, объявления и идея блоками, а не строкой мелких ссылок (план U1, решение 4). */}
        <section aria-labelledby="home-blocks" className="flex flex-col gap-3" data-testid="home-blocks">
          <SectionTitle id="home-blocks">{t('home.blocks.title')}</SectionTitle>
          <ul className="grid grid-cols-1 gap-3 tablet:grid-cols-2">
            {blocks.map(({ href, title, text, icon: Icon }) => (
              <li key={href} className="flex">
                <Link
                  href={href}
                  className="flex min-h-control w-full items-center gap-3 rounded-card border border-border bg-card p-3 outline-none hover:bg-card-soft focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Icon className="size-6 shrink-0 text-link" strokeWidth={2} aria-hidden />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="font-semibold wrap-anywhere">{title}</span>
                    <span className="text-sm text-secondary-foreground">{text}</span>
                  </span>
                  <ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </section>
        {hints !== 'hidden' && (
          <details
            open={hints === 'open'}
            className="group rounded-card border border-border bg-card-soft"
            data-testid="home-hints"
          >
            <summary className="flex min-h-control cursor-pointer list-none [&::-webkit-details-marker]:hidden items-center gap-2 px-4 font-semibold outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
              <ChevronRight className="size-5 shrink-0 transition-transform group-open:rotate-90" aria-hidden />
              <span>{t('home.hints.summary')}</span>
            </summary>
            <div className="flex flex-col gap-3 px-4 pb-4">
              <ul aria-label={t('home.hints.label')} className="flex list-disc flex-col gap-1 ps-5">
                <li>{t('home.hints.report')}</li>
                <li>{t('home.hints.turn')}</li>
                <li>{t('home.hints.visibility')}</li>
              </ul>
              <form action={dismissHintsAction}>
                <Button type="submit" variant="secondary">
                  {t('home.hints.ok')}
                </Button>
              </form>
            </div>
            {hints === 'open' && <HintsSeen />}
          </details>
        )}
      </div>
    </div>
  );
}
