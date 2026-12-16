import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { getEnv } from '@/env';
import { type Locale, TIME_ZONE } from '@/i18n/locales';
import { waitGameLabels } from '@/ui/chat/wait-game/labels';
import { searchResultsLabels } from '@/ui/kb/labels';
import { SiteChat, type SiteChatLabels } from '@/ui/site-chat/SiteChat';

// Чат на сайте Smartup для посетителя без входа (веха C4; ТЗ 19.15 "embed/site-chat", 19.16; план C4, решения 2-7).
// Группа (public): страница не читает сессию и не обращается к базе, только тексты и ключ сайта проверки "не робот".
// Встраивать её можно сайтам виджета, чей ключ стоит в адресе (?key=..., план EXT1-3), без ключа сайтам из
// SITE_SEARCH_EMBED_ORIGINS (как поиск по справке). Всё остальное делает браузер запросами /api/chat/* с токеном
// посетителя в заголовке.

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('channels.site.chat');
  return { title: t('title'), robots: { index: false, follow: false } };
}

const ERRORS = ['bot_check', 'rate_limited', 'visitor_blocked', 'invalid_input', 'turns_full', 'session_closed', 'other'] as const;
const KEYS = [
  'title',
  'intro',
  'introSales',
  'introPartners',
  'reply',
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
  'clarify',
  'newTab',
  'limited',
  'closed',
  'restart',
  'loading',
  'files',
  'phonePlaceholder',
] as const;

const VOICE_KEYS = ['record', 'consent', 'allow', 'cancel', 'recording', 'stop', 'send', 'remove', 'preview', 'denied', 'failed', 'tooLarge', 'sent', 'started', 'stopped'] as const;

/** Ключ виджета из кода вставки (план EXT1-3): 32 шестнадцатеричных знака, иначе основной чат сайта. */
const widgetKey = (value: string | string[] | undefined): string | null => (typeof value === 'string' && /^[0-9a-f]{32}$/.test(value) ? value : null);

export default async function SiteChatPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const locale = (await getLocale()) as Locale;
  const widget = widgetKey((await searchParams).key);
  const t = await getTranslations('channels.site.chat');
  const labels = {
    ...(Object.fromEntries(KEYS.map((key) => [key, t(key)])) as Record<(typeof KEYS)[number], string>),
    // Номер обращения подставляет браузер.
    handedOff: t.raw('handedOff') as string,
    errors: Object.fromEntries(ERRORS.map((code) => [code, t(`errors.${code}`)])) as SiteChatLabels['errors'],
    // Голосовое после передачи (VC1-4, решение 0444); время записи подставляет браузер.
    voice: Object.fromEntries(VOICE_KEYS.map((key) => [key, key === 'recording' ? (t.raw('voice.recording') as string) : t(`voice.${key}`)])) as SiteChatLabels['voice'],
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
  const chat = await getTranslations('client.chat');
  const bar = {
    aiWithStaff: t('bar.waitingStaff'),
    aiDue: t('bar.staffLater'),
    waitingStaff: t('bar.waitingStaff'),
    staffInChat: t('bar.staffInChat'),
    staffDue: t('bar.staffLater'),
    async: t('bar.async'),
    typing: t('bar.typing'),
    // Мини-игра при ожидании ответа сотрудника (план GAME1): те же тексты, что в чате кабинета и виджета.
    game: waitGameLabels((key) => chat.raw(`game.${key}`)),
  };
  const { answer } = await searchResultsLabels();
  return (
    <main data-zone="client" className="mx-auto flex min-h-dvh w-full max-w-prose flex-col bg-background text-foreground">
      <SiteChat locale={locale} widget={widget} botSiteKey={getEnv().TURNSTILE_SITE_KEY} timeZone={TIME_ZONE} labels={labels} answerLabels={answer} barLabels={bar} />
    </main>
  );
}
