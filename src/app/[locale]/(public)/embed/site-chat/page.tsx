import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { getEnv } from '@/env';
import { type Locale, TIME_ZONE } from '@/i18n/locales';
import { searchResultsLabels } from '@/ui/kb/labels';
import { SiteChat, type SiteChatLabels } from '@/ui/site-chat/SiteChat';

// Чат на сайте Smartup для посетителя без входа (веха C4; ТЗ 19.15 "embed/site-chat", 19.16; план C4, решения 2-7).
// Группа (public): страница не читает сессию и не обращается к базе, только тексты и ключ сайта проверки "не робот".
// Встраивать её можно только сайтам из SITE_SEARCH_EMBED_ORIGINS (как поиск по справке). Всё остальное делает
// браузер запросами /api/chat/* с токеном посетителя в заголовке.

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('channels.site.chat');
  return { title: t('title'), robots: { index: false, follow: false } };
}

const ERRORS = ['bot_check', 'rate_limited', 'visitor_blocked', 'invalid_input', 'turns_full', 'session_closed', 'other'] as const;
const KEYS = [
  'title',
  'intro',
  'name',
  'phone',
  'phoneHint',
  'start',
  'starting',
  'privacy',
  'off',
  'helpLink',
  'you',
  'bot',
  'support',
  'message',
  'send',
  'needStaff',
  'helped',
  'notHelped',
  'thanks',
  'preparing',
  'noAnswer',
  'options',
  'limited',
  'closed',
  'restart',
  'loading',
  'files',
  'phonePlaceholder',
] as const;

export default async function SiteChatPage() {
  const locale = (await getLocale()) as Locale;
  const t = await getTranslations('channels.site.chat');
  const labels = {
    ...(Object.fromEntries(KEYS.map((key) => [key, t(key)])) as Record<(typeof KEYS)[number], string>),
    // Номер обращения подставляет браузер.
    handedOff: t.raw('handedOff') as string,
    errors: Object.fromEntries(ERRORS.map((code) => [code, t(`errors.${code}`)])) as SiteChatLabels['errors'],
    // Пометка "не отправлено" (веха C7, поток Д).
    unsent: {
      mark: t('unsent.mark'),
      waiting: t('unsent.waiting'),
      busy: t('unsent.busy'),
      sending: t('unsent.sending'),
      retry: t('unsent.retry'),
      offer: t('unsent.offer'),
      held: t('unsent.held'),
      send: t('unsent.send'),
    },
  } satisfies SiteChatLabels;
  const bar = {
    aiWithStaff: t('bar.waitingStaff'),
    aiDue: t('bar.staffLater'),
    waitingStaff: t('bar.waitingStaff'),
    staffInChat: t('bar.staffInChat'),
    staffDue: t('bar.staffLater'),
    async: t('bar.async'),
    typing: t('bar.typing'),
  };
  const { answer } = await searchResultsLabels();
  return (
    <main data-zone="client" className="mx-auto flex min-h-dvh w-full max-w-prose flex-col gap-4 bg-background p-4 text-foreground">
      <SiteChat locale={locale} botSiteKey={getEnv().TURNSTILE_SITE_KEY} timeZone={TIME_ZONE} labels={labels} answerLabels={answer} barLabels={bar} />
    </main>
  );
}
